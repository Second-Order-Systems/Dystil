use dystil_retrieval::{RetrievalService, SearchRequest};
use dystil_storage::open_capture_database;
use serde::Deserialize;
use std::collections::BTreeMap;

#[derive(Deserialize)]
struct Frame {
    id: i64,
    timestamp: String,
    app: String,
    window: String,
    text: String,
    document_path: Option<String>,
}

#[derive(Deserialize)]
struct LabeledQuery {
    kind: String,
    query: String,
    expected: Vec<String>,
    app: Option<String>,
    start_time: Option<String>,
    end_time: Option<String>,
    known_gap: Option<String>,
}
#[derive(Deserialize)]
struct Fixture {
    frames: Vec<Frame>,
    queries: Vec<LabeledQuery>,
}

#[derive(Default)]
struct Score {
    queries: usize,
    hits: usize,
    expected: usize,
    found: usize,
}

#[tokio::test]
async fn labeled_queries() {
    let fixture: Fixture =
        serde_json::from_str(include_str!("fixtures/labeled_queries.json")).unwrap();
    let directory = tempfile::tempdir().unwrap();
    let pool = open_capture_database(directory.path().join("db.sqlite"))
        .await
        .unwrap();

    let mut scores: BTreeMap<&str, Score> = BTreeMap::new();

    for frame in &fixture.frames {
        sqlx::query(
            "INSERT INTO frames(id, timestamp, app_name, window_name, frame_text,document_path)
            VALUES (?1, ?2, ?3, ?4, ?5 , ?6)",
        )
        .bind(frame.id)
        .bind(&frame.timestamp)
        .bind(&frame.app)
        .bind(&frame.window)
        .bind(&frame.text)
        .bind(&frame.document_path)
        .execute(&pool)
        .await
        .unwrap();
    }

    let retrieval = RetrievalService::new(pool);

    for case in &fixture.queries {
        let page = retrieval
            .search(SearchRequest {
                query: case.query.clone(),
                limit: Some(5),
                app_name: case.app.clone(),
                start_time: case.start_time.clone(),
                end_time: case.end_time.clone(),
                ..Default::default()
            })
            .await
            .unwrap();
        let ids: Vec<String> = page
            .records
            .iter()
            .map(|record| record.evidence_id.to_string())
            .collect();

        if let Some(app) = &case.app {
            assert!(
                page.records
                    .iter()
                    .all(|record| record.app_name.as_ref() == Some(app)),
                "app filter returned another app"
            );
        }
        if let Some(start) = &case.start_time {
            assert!(
                page.records.iter().all(|record| &record.timestamp >= start),
                "time filter returned an earlier record"
            );
        }
        //  Expected records present in the top results
        let found = case
            .expected
            .iter()
            .filter(|id| ids.contains(&id.to_string()))
            .count();

        if let Some(gap) = &case.known_gap {
            assert_eq!(
                found, 0,
                "{:?} is found now; remove its known_gap",
                case.query
            );
            println!("GAP {} {:?}: {gap}", case.kind, case.query);
            continue;
        }
        if let Some(end) = &case.end_time {
            assert!(
                page.records.iter().all(|record| &record.timestamp <= end),
                "time filter returned a later record"
            );
        }

        let status = if found > 0 { "HIT" } else { "MISS" };
        println!(
            "{status} {} {:?}: {found}/{} found, got {ids:?}",
            case.kind,
            case.query,
            case.expected.len()
        );

        let score = scores.entry(&case.kind).or_default();
        score.queries += 1;
        score.hits += usize::from(found > 0);
        score.expected += case.expected.len();
        score.found += found;
    }

    println!("\nkind        hit@5   records found");
    for (kind, score) in &scores {
        println!(
            "{kind:<10}  {}/{}     {}/{}",
            score.hits, score.queries, score.found, score.expected
        );
    }

    let exact = &scores["exact"];
    assert_eq!(exact.found, exact.expected, "exact search regressed");
}
