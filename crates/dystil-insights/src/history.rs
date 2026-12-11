use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, Duration};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;

use crate::{store::observation_from_row, ObservationRecord, Result};

const LOOKBACK_DAYS: i64 = 7;
const MAX_PER_IDENTIFIER: usize = 5;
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
         AND NOT EXISTS (
             SELECT 1 FROM occurrences c, json_each(c.observation_ids_json) used
             WHERE used.value=o.observation_id
         )
         ORDER BY julianday(o.occurred_at) DESC,o.sequence DESC",
    )
    .bind((*earliest - Duration::days(LOOKBACK_DAYS)).to_rfc3339())
    .bind(latest.to_rfc3339())
    .fetch_all(pool)
    .await?;
    let mut counts = BTreeMap::new();
    let mut results = Vec::new();
    for row in rows {
        let mut observation = observation_from_row(row)?;
        let Ok(at) = DateTime::parse_from_rfc3339(&observation.occurred_at) else {
            continue;
        };
        let matching: Vec<_> = identifiers(&observation.statement)
            .into_iter()
            .filter(|key| {
                counts.get(key).copied().unwrap_or(0) < MAX_PER_IDENTIFIER
                    && triggers.get(key).is_some_and(|times| {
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
        let mut sources = Vec::new();
        for id in &observation.evidence_ids {
            let excerpt: Option<String> = sqlx::query_scalar(
                "SELECT excerpt FROM evidence e WHERE evidence_id=?1
                 AND policy_allowed=1 AND redaction_ready=1 AND deleted=0 AND sensitive=0
                 AND NOT EXISTS (
                     SELECT 1 FROM occurrences c, json_each(c.evidence_ids_json) used
                     WHERE used.value=e.evidence_id
                 )",
            )
            .bind(id)
            .fetch_optional(pool)
            .await?;
            if let Some(excerpt) = excerpt {
                sources.push((id, excerpt));
            }
        }
        // The statement may include information from any cited source.
        if sources.len() != observation.evidence_ids.len() {
            continue;
        }
        let mut excerpts = Vec::new();
        for identifier in matching {
            if let Some((id, text)) = sources.iter().find_map(|(id, excerpt)| {
                excerpt.lines().find_map(|line| {
                    let text: String = line.chars().take(EXCERPT_CHARS).collect();
                    identifiers(&text)
                        .contains(&identifier)
                        .then_some((*id, text))
                })
            }) {
                *counts.entry(identifier.clone()).or_insert(0) += 1;
                excerpts.push(HistoricalExcerpt {
                    identifier,
                    evidence_id: id.clone(),
                    text,
                });
            }
        }
        if !excerpts.is_empty() {
            observation
                .evidence_ids
                .retain(|id| excerpts.iter().any(|excerpt| &excerpt.evidence_id == id));
            results.push(HistoricalObservation {
                observation,
                excerpts,
            });
        }
    }
    Ok(results)
}

fn identifiers(statement: &str) -> BTreeSet<String> {
    statement
        .split(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_'))
        .filter_map(|token| {
            let (prefix, number) = token.split_once('-')?;
            (!prefix.is_empty()
                && prefix.bytes().all(|c| c.is_ascii_alphabetic())
                && !number.is_empty()
                && number.bytes().all(|c| c.is_ascii_digit()))
            .then(|| token.to_ascii_uppercase())
        })
        .collect()
}
