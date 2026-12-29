use dystil_retrieval::{
    ContextRequest, DataStatus, EvidenceId, OverviewRequest, RangeRequest, RetrievalService,
    SearchRequest,
};
use dystil_storage::open_capture_database;
use tempfile::tempdir;

async fn seeded() -> (tempfile::TempDir, RetrievalService) {
    let directory = tempdir().unwrap();
    let pool = open_capture_database(directory.path().join("db.sqlite"))
        .await
        .unwrap();
    for (timestamp, app, window, url, text) in [
        (
            "2026-07-31T09:00:00Z",
            "Slack",
            "team-dystil",
            None,
            "Rahul: I updated DYS-142 with the authentication rollout details",
        ),
        (
            "2026-07-31T09:01:00Z",
            "Jira",
            "DYS-142 authentication",
            Some("https://jira.example/browse/DYS-142"),
            "DYS-142 authentication rollout owner Rahul status in progress",
        ),
        (
            "2026-07-31T09:02:00Z",
            "Cursor",
            "auth.rs — dystil",
            None,
            "Fixed token validation error in auth.rs for the rollout",
        ),
        (
            "2026-07-31T09:12:00Z",
            "Slack",
            "team-dystil",
            None,
            "Rahul: I updated DYS-142 with the authentication rollout details",
        ),
    ] {
        sqlx::query(
            "INSERT INTO frames(timestamp, app_name, window_name, browser_url, frame_text)
             VALUES (?1, ?2, ?3, ?4, ?5)",
        )
        .bind(timestamp)
        .bind(app)
        .bind(window)
        .bind(url)
        .bind(text)
        .execute(&pool)
        .await
        .unwrap();
    }
    sqlx::query(
        "INSERT INTO ui_events(timestamp, event_type, text_content, app_name, window_title)
         VALUES ('2026-07-31T09:01:30Z', 'click', 'Opened DYS-142', 'Jira', 'DYS-142 authentication')",
    )
    .execute(&pool)
    .await
    .unwrap();
    (directory, RetrievalService::new(pool))
}

#[tokio::test]
async fn search_returns_stable_bounded_deduplicated_evidence() {
    let (_directory, retrieval) = seeded().await;
    let page = retrieval
        .search(SearchRequest {
            query: "DYS-142".into(),
            start_time: Some("2026-07-31T00:00:00Z".into()),
            end_time: Some("2026-08-01T00:00:00Z".into()),
            limit: Some(10),
            max_snippet_chars: Some(160),
            ..Default::default()
        })
        .await
        .unwrap();
    assert!(page.records.len() >= 2);
    assert!(page.records.iter().all(|record| {
        record.evidence_id.to_string().contains(':')
            && record.deep_link.starts_with("dystil://evidence/")
            && record.text.chars().count() <= 160
    }));
    assert_eq!(
        page.records
            .iter()
            .filter(|record| record.app_name.as_deref() == Some("Slack"))
            .count(),
        1
    );
}

#[tokio::test]
async fn source_context_and_range_expand_search_without_unbounded_payloads() {
    let (_directory, retrieval) = seeded().await;
    let source = retrieval
        .get_source(&"frame:2".parse::<EvidenceId>().unwrap(), Some(500))
        .await
        .unwrap();
    assert!(source.text.contains("authentication rollout"));

    let context = retrieval
        .context(ContextRequest {
            evidence_id: "frame:2".parse().unwrap(),
            before_seconds: Some(90),
            after_seconds: Some(90),
            limit: Some(10),
            max_content_chars: Some(500),
        })
        .await
        .unwrap();
    assert!(context
        .records
        .iter()
        .any(|record| record.source_type == "event"));
    assert!(context
        .records
        .iter()
        .any(|record| record.app_name.as_deref() == Some("Slack")));

    let range = retrieval
        .range(RangeRequest {
            start_time: "2026-07-31T09:00:00Z".into(),
            end_time: "2026-07-31T09:03:00Z".into(),
            app_name: Some("Cursor".into()),
            limit: Some(5),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(range.records.len(), 1);
    assert_eq!(range.records[0].app_name.as_deref(), Some("Cursor"));
}

#[tokio::test]
async fn overview_is_deterministic_and_diagnoses_coverage_and_filters() {
    let (_directory, retrieval) = seeded().await;
    let overview = retrieval
        .overview(OverviewRequest {
            start_time: Some("2026-07-31T09:00:00Z".into()),
            end_time: Some("2026-07-31T09:15:00Z".into()),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(overview.data_status, DataStatus::SparseCoverage);
    assert_eq!(overview.frame_count, 4);
    assert_eq!(overview.event_count, 1);
    assert_eq!(overview.estimated_active_minutes, 2.0);
    assert!(overview
        .transitions
        .iter()
        .any(|transition| { transition.from == "Slack" && transition.to == "Jira" }));
    assert!(overview.health.fts_consistent);

    let filtered = retrieval
        .overview(OverviewRequest {
            start_time: Some("2026-07-31T09:00:00Z".into()),
            end_time: Some("2026-07-31T09:15:00Z".into()),
            app_name: Some("Notion".into()),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(filtered.data_status, DataStatus::FiltersTooRestrictive);
}

async fn insert_frame(retrieval: &RetrievalService, timestamp: &str, text: &str) {
    sqlx::query("INSERT INTO frames(timestamp, app_name, frame_text) VALUES (?1, 'App', ?2)")
        .bind(timestamp)
        .bind(text)
        .execute(retrieval.pool())
        .await
        .unwrap();
}

async fn empty() -> (tempfile::TempDir, RetrievalService) {
    let directory = tempdir().unwrap();
    let pool = open_capture_database(directory.path().join("db.sqlite"))
        .await
        .unwrap();
    (directory, RetrievalService::new(pool))
}

#[tokio::test]
async fn missing_dates_cover_the_default_period_and_explicit_dates_win() {
    let (_directory, retrieval) = empty().await;
    let now = chrono::Utc::now();
    for days in [1, 10, 40] {
        insert_frame(
            &retrieval,
            &(now - chrono::Duration::days(days)).to_rfc3339(),
            &format!("invoice from {days} days ago"),
        )
        .await;
    }
    let search = |start_time: Option<String>| SearchRequest {
        query: "invoice".into(),
        start_time,
        limit: Some(10),
        ..Default::default()
    };

    let page = retrieval.search(search(None)).await.unwrap();
    assert_eq!(page.records.len(), 2);
    let used = |value: &str| chrono::DateTime::parse_from_rfc3339(value).unwrap();
    assert_eq!(
        (used(&page.end_time) - used(&page.start_time)).num_days(),
        30
    );
    let overview = retrieval
        .overview(OverviewRequest::default())
        .await
        .unwrap();
    assert_eq!(overview.frame_count, 2);

    let explicit = (now - chrono::Duration::days(60)).to_rfc3339();
    let page = retrieval.search(search(Some(explicit))).await.unwrap();
    assert_eq!(page.records.len(), 3);

    let week = retrieval.clone().with_default_days(7);
    assert_eq!(week.search(search(None)).await.unwrap().records.len(), 1);
    let overview = week.overview(OverviewRequest::default()).await.unwrap();
    assert_eq!(overview.frame_count, 1);
}

#[tokio::test]
async fn invalid_dates_are_errors_instead_of_empty_results() {
    let (_directory, retrieval) = seeded().await;
    let end = "2026-07-31T10:00:00Z";
    for (start, expected) in [
        ("yesterday", "start_time must be RFC3339 with an offset"),
        ("2026-07-31", "start_time must be RFC3339 with an offset"),
        (
            "2026-07-31T09:00:00",
            "start_time must be RFC3339 with an offset",
        ),
        ("", "start_time must be RFC3339 with an offset"),
        ("2026-07-31T11:00:00Z", "start_time must be before end_time"),
    ] {
        let search = retrieval
            .search(SearchRequest {
                query: "DYS-142".into(),
                start_time: Some(start.into()),
                end_time: Some(end.into()),
                ..Default::default()
            })
            .await
            .unwrap_err();
        let range = retrieval
            .range(RangeRequest {
                start_time: start.into(),
                end_time: end.into(),
                ..Default::default()
            })
            .await
            .unwrap_err();
        let overview = retrieval
            .overview(OverviewRequest {
                start_time: Some(start.into()),
                end_time: Some(end.into()),
                ..Default::default()
            })
            .await
            .unwrap_err();
        for error in [search, range, overview] {
            assert!(error.to_string().contains(expected), "{start}: {error}");
        }
    }

    // The same moment in another offset selects the same records.
    let range = retrieval
        .range(RangeRequest {
            start_time: "2026-07-31T14:30:00+05:30".into(),
            end_time: "2026-07-31T14:33:00+05:30".into(),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(range.records.len(), 4);
}

#[tokio::test]
async fn context_keeps_the_requested_record_and_its_nearest_neighbours() {
    let (_directory, retrieval) = empty().await;
    // frame:1..=60, one second apart.
    for second in 0..60 {
        insert_frame(
            &retrieval,
            &format!("2026-07-31T09:00:{second:02}Z"),
            &format!("record {second}"),
        )
        .await;
    }
    for (requested, limit, first, last, has_more) in [
        (30, 20, 21, 40, true),
        // Spare places on a short side go to the other side.
        (3, 20, 1, 20, true),
        (58, 20, 41, 60, true),
        (30, 1, 30, 30, true),
    ] {
        let page = retrieval
            .context(ContextRequest {
                evidence_id: EvidenceId::new("frame", requested).unwrap(),
                before_seconds: None,
                after_seconds: None,
                limit: Some(limit),
                max_content_chars: None,
            })
            .await
            .unwrap();
        let ids = page
            .records
            .iter()
            .map(|record| record.evidence_id.row_id())
            .collect::<Vec<_>>();
        assert_eq!(ids, (first..=last).collect::<Vec<i64>>());
        assert_eq!(page.has_more, has_more);
    }

    let page = retrieval
        .context(ContextRequest {
            evidence_id: EvidenceId::new("frame", 30).unwrap(),
            before_seconds: Some(2),
            after_seconds: Some(2),
            limit: Some(5),
            max_content_chars: None,
        })
        .await
        .unwrap();
    assert_eq!(page.records.len(), 5);
    assert!(!page.has_more);
}
