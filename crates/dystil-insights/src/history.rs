use std::collections::{BTreeMap, BTreeSet, HashSet};

use chrono::{DateTime, Duration};
use serde::{Deserialize, Serialize};
use sqlx::{SqliteConnection, SqlitePool};

use crate::{store::observation_from_row, ObservationRecord, Result};

const LOOKBACK_DAYS: i64 = 7;
const MAX_PER_IDENTIFIER: usize = 5;
const MAX_CONTEXT_OBSERVATIONS: usize = 20;
const MAX_CONTEXT_BYTES: usize = 12 * 1024;
const EXCERPT_CHARS: usize = 1_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct HistoricalObservation {
    pub observation: ObservationRecord,
    pub excerpts: Vec<HistoricalExcerpt>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct HistoricalExcerpt {
    pub identifier: String,
    pub evidence_id: String,
    pub text: String,
}

#[derive(Default, Deserialize)]
pub(crate) struct HistoricalContext {
    #[serde(default)]
    pub historical_observations: Vec<HistoricalObservation>,
}

pub(crate) async fn still_admissible(
    connection: &mut SqliteConnection,
    history: &[HistoricalObservation],
) -> Result<bool> {
    if history.is_empty() {
        return Ok(true);
    }
    let ids: Vec<_> = history
        .iter()
        .map(|item| &item.observation.observation_id)
        .collect();
    // An observation statement was derived from all of its original sources,
    // including sources omitted from this packet's case-specific excerpts.
    Ok(sqlx::query_scalar(
        "SELECT NOT EXISTS (
            SELECT 1 FROM json_each(?1) selected
            LEFT JOIN observations o ON o.observation_id=selected.value
            WHERE o.observation_id IS NULL OR EXISTS (
                SELECT 1 FROM json_each(o.evidence_ids_json) cited
                LEFT JOIN evidence e ON e.evidence_id=cited.value
                WHERE e.evidence_id IS NULL OR e.deleted!=0 OR e.sensitive!=0
                   OR e.policy_allowed!=1 OR e.redaction_ready!=1
            )
        )",
    )
    .bind(serde_json::to_string(&ids)?)
    .fetch_one(connection)
    .await?)
}

#[derive(sqlx::FromRow)]
struct CitedSource {
    evidence_id: String,
    excerpt: String,
    app: Option<String>,
    window: Option<String>,
    used: bool,
}

type Surface = (Option<String>, Option<String>);

struct Match {
    observation_index: usize,
    excerpt: HistoricalExcerpt,
    surface: Surface,
}

pub(crate) async fn retrieve(
    pool: &SqlitePool,
    pending: &[ObservationRecord],
) -> Result<Vec<HistoricalObservation>> {
    let mut triggers = BTreeMap::<_, Vec<_>>::new();
    for observation in pending {
        let Ok(at) = DateTime::parse_from_rfc3339(&observation.occurred_at) else {
            continue;
        };
        for identifier in identifiers(&observation.statement) {
            triggers.entry(identifier).or_default().push(at);
        }
    }
    let window = triggers.values().flatten();
    let (Some(earliest), Some(latest)) = (window.clone().min(), window.max()) else {
        return Ok(Vec::new());
    };
    let rows = sqlx::query(
        "SELECT o.* FROM observations o
         JOIN job_observations j ON j.observation_id=o.observation_id
         JOIN inference_jobs i ON i.job_id=j.job_id AND i.status='accepted'
         WHERE julianday(o.occurred_at) BETWEEN julianday(?1) AND julianday(?2)
         AND o.observation_id NOT IN (
             SELECT used.value FROM occurrences c, json_each(c.observation_ids_json) used
             WHERE used.type='text'
         )
         ORDER BY julianday(o.occurred_at) DESC,o.sequence DESC",
    )
    .bind((*earliest - Duration::days(LOOKBACK_DAYS)).to_rfc3339())
    .bind(latest.to_rfc3339())
    .fetch_all(pool)
    .await?;
    let mut observations = Vec::new();
    let mut matches = BTreeMap::<String, Vec<Match>>::new();
    for row in rows {
        let observation = observation_from_row(row)?;
        let Ok(at) = DateTime::parse_from_rfc3339(&observation.occurred_at) else {
            continue;
        };
        let matching: Vec<_> = identifiers(&observation.statement)
            .into_iter()
            .filter(|key| {
                triggers.get(key).is_some_and(|times| {
                    times.iter().any(|time| {
                        at < *time
                            && time.signed_duration_since(at) <= Duration::days(LOOKBACK_DAYS)
                    })
                })
            })
            .collect();
        if matching.is_empty() {
            continue;
        }
        let sources = sqlx::query_as::<_, CitedSource>(
            "SELECT e.evidence_id,e.excerpt,e.app,e.window,
                    EXISTS(SELECT 1 FROM occurrences c, json_each(c.evidence_ids_json) used
                           WHERE used.value=e.evidence_id) AS used
             FROM evidence e JOIN json_each(?1) cited ON cited.value=e.evidence_id
             WHERE policy_allowed=1 AND redaction_ready=1 AND deleted=0 AND sensitive=0
             ORDER BY cited.key",
        )
        .bind(serde_json::to_string(&observation.evidence_ids)?)
        .fetch_all(pool)
        .await?;
        // The statement may include information from any cited source.
        if sources.len() != observation.evidence_ids.len() {
            continue;
        }
        let observation_index = observations.len();
        let mut matched = false;
        for identifier in matching {
            if let Some((source, text)) = matching_excerpt(&sources, &identifier) {
                matches.entry(identifier.clone()).or_default().push(Match {
                    observation_index,
                    surface: (source.app.clone(), source.window.clone()),
                    excerpt: HistoricalExcerpt {
                        identifier,
                        evidence_id: source.evidence_id.clone(),
                        text: text.to_owned(),
                    },
                });
                matched = true;
            }
        }
        if matched {
            observations.push(observation);
        }
    }
    pack_context(&observations, matches)
}

fn matching_excerpt<'a>(
    sources: &'a [CitedSource],
    identifier: &str,
) -> Option<(&'a CitedSource, &'a str)> {
    sources
        .iter()
        .filter(|source| !source.used)
        .flat_map(|source| source.excerpt.lines().map(move |line| (source, line)))
        .filter(|(_, line)| {
            // Keep the complete line so a shortened excerpt cannot hide another case.
            let keys = identifiers(line);
            keys.len() == 1 && keys.contains(identifier) && line.chars().count() <= EXCERPT_CHARS
        })
        .max_by_key(|(_, line)| line.len())
}

fn pack_context(
    observations: &[ObservationRecord],
    matches: BTreeMap<String, Vec<Match>>,
) -> Result<Vec<HistoricalObservation>> {
    let mut ranked = Vec::new();
    for matches in matches.into_values() {
        let mut seen = HashSet::new();
        let mut surface_depth = BTreeMap::new();
        let mut distinct = Vec::new();
        for candidate in matches {
            if seen.insert((candidate.surface.clone(), candidate.excerpt.text.clone())) {
                let depth = surface_depth.entry(candidate.surface).or_insert(0);
                distinct.push((*depth, candidate.observation_index, candidate.excerpt));
                *depth += 1;
            }
        }
        // Use one match from each surface before returning to repeated visits.
        distinct.sort_by_key(|(depth, index, _)| (*depth, *index));
        ranked.extend(
            distinct
                .into_iter()
                .take(MAX_PER_IDENTIFIER)
                .enumerate()
                .map(|(slot, (_, index, excerpt))| (slot, index, excerpt)),
        );
    }
    ranked.sort_by_key(|(slot, index, _)| (*slot, *index));
    let mut packed = BTreeMap::<usize, HistoricalObservation>::new();
    let mut total_bytes = 2; // JSON array brackets
    for (_, index, excerpt) in ranked {
        let previous = packed.get(&index);
        if previous.is_none() && packed.len() == MAX_CONTEXT_OBSERVATIONS {
            continue;
        }
        let mut item = previous.cloned().unwrap_or_else(|| {
            let mut observation = observations[index].clone();
            observation.evidence_ids.clear();
            HistoricalObservation {
                observation,
                excerpts: Vec::new(),
            }
        });
        let previous_bytes = if let Some(previous) = previous {
            serde_json::to_vec(previous)?.len()
        } else {
            0
        };
        if !item.observation.evidence_ids.contains(&excerpt.evidence_id) {
            item.observation
                .evidence_ids
                .push(excerpt.evidence_id.clone());
        }
        item.excerpts.push(excerpt);
        let bytes = serde_json::to_vec(&item)?.len() - previous_bytes
            + usize::from(previous.is_none() && !packed.is_empty());
        if total_bytes + bytes <= MAX_CONTEXT_BYTES {
            total_bytes += bytes;
            packed.insert(index, item);
        }
    }
    Ok(packed.into_values().collect())
}

pub(crate) fn identifiers(statement: &str) -> BTreeSet<String> {
    let mut keys = BTreeSet::new();
    for token in statement.split(|c: char| {
        c.is_whitespace() || matches!(c, '<' | '>' | '(' | ')' | '[' | ']' | '"' | '\'' | '\u{60}')
    }) {
        let token = token.trim_end_matches(['.', ',', ';']);
        if let Some(rest) = token.strip_prefix("https://") {
            // Keep path, query and fragment spelling. A bare site is not a reference.
            if rest.split_once('/').is_some_and(|(host, path)| {
                !host.is_empty() && !host.contains('@') && !path.is_empty()
            }) {
                keys.insert(token.to_owned());
            }
            continue;
        }
        keys.extend(
            token
                .split(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_'))
                .filter_map(|token| {
                    let (prefix, number) = token.split_once('-')?;
                    (!prefix.is_empty()
                        && prefix.bytes().all(|c| c.is_ascii_alphabetic())
                        && !number.is_empty()
                        && number.bytes().all(|c| c.is_ascii_digit()))
                    .then(|| token.to_ascii_uppercase())
                }),
        );
    }
    keys
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ObservationCertainty;

    #[test]
    fn matches_full_reference_tokens_and_preserves_document_link_identity() {
        assert_eq!(
            identifiers("order-142, ORDER-1420, 142, 2026-12-11, <https://example.test/doc/AbC> https://example.test/"),
            ["ORDER-142", "ORDER-1420", "https://example.test/doc/AbC"]
                .into_iter().map(str::to_owned).collect(),
        );
        assert_ne!(
            identifiers("https://example.test/doc/AbC"),
            identifiers("https://example.test/doc/abc"),
        );
    }

    #[test]
    fn caps_whole_packet_bytes_and_observation_count() {
        for (excerpt_chars, expected_limit) in [(10, MAX_CONTEXT_OBSERVATIONS), (900, 10)] {
            let mut observations = Vec::new();
            let mut matches = BTreeMap::new();
            for i in 0..30 {
                let identifier = format!("ORDER-{i}");
                observations.push(ObservationRecord {
                    observation_id: format!("obs-{i}"),
                    source_key: format!("capture:{i}"),
                    occurred_at: "2026-08-02T10:00:00Z".into(),
                    statement: format!("Order update for {identifier}"),
                    certainty: ObservationCertainty::Explicit,
                    evidence_ids: vec![format!("evidence-{i}")],
                });
                matches.insert(
                    identifier.clone(),
                    vec![Match {
                        observation_index: i,
                        surface: (Some("Mail".into()), None),
                        excerpt: HistoricalExcerpt {
                            identifier,
                            evidence_id: format!("evidence-{i}"),
                            text: "x".repeat(excerpt_chars),
                        },
                    }],
                );
            }
            let packed = pack_context(&observations, matches).unwrap();
            assert_eq!(packed.len(), expected_limit);
            assert!(serde_json::to_vec(&packed).unwrap().len() <= MAX_CONTEXT_BYTES);
        }
    }
}
