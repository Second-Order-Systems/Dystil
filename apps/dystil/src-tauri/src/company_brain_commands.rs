use std::collections::BTreeMap;

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use specta::Type;

#[derive(Deserialize, Serialize, Type)]
pub struct CompanyWorkItem {
    id: String,
    description: String,
    refresh_pending: bool,
}

#[derive(Deserialize, Serialize, Type)]
pub struct CompanyWorkMatch {
    item: CompanyWorkItem,
}

#[derive(Deserialize, Serialize, Type)]
pub struct CompanyWorkDetails {
    description: String,
    statuses: BTreeMap<String, CompanyWorkStatus>,
    uncertainty: CompanyWorkUncertainty,
    obligations: Vec<CompanyWorkObligation>,
    state_claims: Vec<CompanyWorkClaim>,
}

#[derive(Deserialize, Serialize, Type)]
pub struct CompanyWorkStatus {
    status: Option<String>,
    active_claims: Vec<String>,
    superseded_by: BTreeMap<String, Vec<String>>,
    knowledge_state: Option<String>,
}

#[derive(Deserialize, Serialize, Type)]
pub struct CompanyWorkClaim {
    id: String,
    aspect: String,
    state: String,
    authority_verified: bool,
    applicable: Option<bool>,
    evidence_ids: Vec<String>,
}

#[derive(Deserialize, Serialize, Type)]
pub struct CompanyWorkUncertainty {
    unconfirmed_aspects: Vec<String>,
    responsibility_unconfirmed: bool,
}

#[derive(Deserialize, Serialize, Type)]
pub struct CompanyWorkObligation {
    kind: String,
    action: String,
    owner: Option<String>,
    status: String,
}

#[derive(Deserialize, Serialize, Type)]
pub struct CompanyEvidence {
    id: String,
    text: String,
    provider: String,
    effective_at: Option<String>,
}

#[derive(Deserialize, Serialize, Type)]
pub struct CompanyRelatedWork {
    source: String,
    target: String,
    relationship: String,
}

async fn read_knowledge<T: DeserializeOwned>(
    resource: &[&str],
    query: &[(&str, &str)],
) -> Result<T, String> {
    if !cfg!(feature = "enterprise-client")
        || crate::app_policy::current().edition != crate::app_policy::Edition::Enterprise
    {
        return Err("Company Memory is unavailable for the active policy.".into());
    }
    let (session, device) = crate::auth::company_brain_credentials().await?;
    let base = crate::auth::cloud_base_url()?;
    request_knowledge(&base, &session, &device, resource, query).await
}

async fn request_knowledge<T: DeserializeOwned>(
    base: &str,
    session: &str,
    device: &str,
    resource: &[&str],
    query: &[(&str, &str)],
) -> Result<T, String> {
    request_company_brain(
        base,
        session,
        device,
        "knowledge",
        reqwest::Method::GET,
        resource,
        query,
        None,
        None,
    )
    .await
}

async fn send_company_brain(
    base: &str,
    session: &str,
    device: &str,
    area: &str,
    method: reqwest::Method,
    resource: &[&str],
    query: &[(&str, &str)],
    body: Option<serde_json::Value>,
    key: Option<String>,
) -> Result<reqwest::Response, String> {
    let mut url = reqwest::Url::parse(&format!("{}/v1/{area}", base.trim_end_matches('/')))
        .map_err(|_| "Company Memory is unavailable.")?;
    url.path_segments_mut()
        .map_err(|_| "Company Memory is unavailable.")?
        .extend(resource);
    let mut device_header = reqwest::header::HeaderValue::from_str(device)
        .map_err(|_| "Sign in to your organization again to continue.")?;
    device_header.set_sensitive(true);
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Company Memory is unavailable.")?;
    let mut request = client
        .request(method, url)
        .bearer_auth(session)
        .header("x-dystil-device-token", device_header)
        .query(query);
    if let Some(body) = body {
        request = request.json(&body);
    }
    if let Some(key) = key {
        request = request.header("idempotency-key", key);
    }
    let response = request
        .send()
        .await
        .map_err(|_| "Could not reach Company Memory. Check your connection and retry.")?;
    match response.status().as_u16() {
        200 | 204 => Ok(response),
        401 => Err("Sign in to your organization again to continue.".into()),
        403 => Err("Assistance consent required.".into()),
        400 | 409 | 422 => Err("Invalid request or changed processing terms.".into()),
        404 => Err("This Company Memory resource is unavailable.".into()),
        429 => Err("Too many Company Memory requests. Wait a moment and retry.".into()),
        _ => Err("Company Memory is temporarily unavailable. Retry shortly.".into()),
    }
}

async fn request_company_brain<T: DeserializeOwned>(
    base: &str,
    session: &str,
    device: &str,
    area: &str,
    method: reqwest::Method,
    resource: &[&str],
    query: &[(&str, &str)],
    body: Option<serde_json::Value>,
    key: Option<String>,
) -> Result<T, String> {
    let response = send_company_brain(
        base, session, device, area, method, resource, query, body, key,
    )
    .await?;
    response
        .json()
        .await
        .map_err(|_| "Company Memory returned an invalid response.".into())
}

async fn request_company_brain_empty(
    base: &str,
    session: &str,
    device: &str,
    area: &str,
    method: reqwest::Method,
    resource: &[&str],
    key: Option<String>,
) -> Result<(), String> {
    send_company_brain(
        base,
        session,
        device,
        area,
        method,
        resource,
        &[],
        None,
        key,
    )
    .await
    .map(|_| ())
}

#[tauri::command]
#[specta::specta]
pub async fn company_memory_available() -> Result<bool, String> {
    read_knowledge(&["availability"], &[]).await
}

#[tauri::command]
#[specta::specta]
pub async fn company_work_search(query: String) -> Result<Vec<CompanyWorkMatch>, String> {
    read_knowledge(&["work-items"], &[("query", &query)]).await
}

#[tauri::command]
#[specta::specta]
pub async fn company_work_get(id: String) -> Result<CompanyWorkDetails, String> {
    read_knowledge(&["work-items", &id], &[]).await
}

#[tauri::command]
#[specta::specta]
pub async fn company_work_timeline(id: String) -> Result<Vec<CompanyEvidence>, String> {
    read_knowledge(&["work-items", &id, "timeline"], &[]).await
}

#[tauri::command]
#[specta::specta]
pub async fn company_work_related(id: String) -> Result<Vec<CompanyRelatedWork>, String> {
    read_knowledge(&["work-items", &id, "related"], &[]).await
}

#[tauri::command]
#[specta::specta]
pub async fn company_evidence_get(id: String) -> Result<CompanyEvidence, String> {
    read_knowledge(&["evidence", &id], &[]).await
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceConsent {
    terms_version: String,
    granted: bool,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceCreated {
    id: String,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceRequestView {
    id: String,
    objective: String,
    status: String,
    candidate_ids: Vec<String>,
    selected_work_item_id: Option<String>,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceRunSummary {
    id: String,
    status: String,
    stage: String,
    attempt: i32,
    failure_code: Option<String>,
    created_at: String,
    updated_at: String,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceArtifactRef {
    id: String,
    revision: i32,
    kind: String,
    validation_status: String,
    created_at: String,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceHistoryEntry {
    id: String,
    title: String,
    objective: String,
    request_count: i64,
    created_at: String,
    last_activity: String,
    #[serde(default)]
    runs: Vec<AssistanceRunSummary>,
    #[serde(default)]
    artifacts: Vec<AssistanceArtifactRef>,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceDeleted {
    deleted: i64,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceSessionView {
    id: String,
    requests: Vec<AssistanceRequestView>,
    #[serde(default)]
    runs: Vec<AssistanceRunSummary>,
    #[serde(default)]
    artifacts: Vec<AssistanceArtifactRef>,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceRunView {
    id: String,
    session_id: String,
    status: String,
    stage: String,
    attempt: i32,
    failure_code: Option<String>,
    result_status: Option<String>,
    findings: Option<AssistanceBriefView>,
}

#[derive(Deserialize)]
struct RawAssistanceRun {
    id: String,
    session_id: String,
    status: String,
    stage: String,
    attempt: i32,
    failure_code: Option<String>,
    #[serde(default)]
    result: Option<AssistanceBriefView>,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceFact {
    aspect: String,
    state: String,
    knowledge_state: String,
    applicability: String,
    evidence_ids: Vec<String>,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceGap {
    field: String,
    suggested_action: String,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceFollowup {
    question: String,
    recipient: Option<String>,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceBriefRequest {
    id: String,
    objective: String,
    status: String,
    facts: Vec<AssistanceFact>,
    obligations: Vec<CompanyWorkObligation>,
    evidence: Vec<CompanyEvidence>,
    gaps: Vec<AssistanceGap>,
    followups: Vec<AssistanceFollowup>,
    #[serde(default)]
    investigation_leads: Vec<AssistanceLead>,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceLead {
    text: String,
    provider: String,
    source_id: String,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceBriefView {
    result_status: String,
    requests: Vec<AssistanceBriefRequest>,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceContact {
    id: String,
    customer_id: String,
    name: String,
    email: Option<String>,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceArtifactClaim {
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    statement: Option<String>,
    #[serde(default)]
    aspect: Option<String>,
    #[serde(default)]
    state: Option<String>,
    #[serde(default)]
    evidence_ids: Vec<String>,
    #[serde(default)]
    approval_ids: Vec<String>,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceArtifactContent {
    #[serde(default)]
    paragraphs: Vec<String>,
    answer_status: Option<String>,
    #[serde(default)]
    unsupported_paragraphs: Vec<u32>,
    #[serde(default)]
    missing_qualification: bool,
    #[serde(default)]
    requests: Vec<AssistanceBriefRequest>,
    #[serde(default)]
    questions: Vec<AssistanceFollowup>,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceArtifactAudience {
    #[serde(rename = "type")]
    audience_type: String,
    customer_id: Option<String>,
    #[serde(default)]
    recipient_ids: Vec<String>,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceArtifactView {
    id: String,
    revision: i32,
    kind: String,
    audience: AssistanceArtifactAudience,
    context_version: String,
    validation_status: String,
    content: Option<AssistanceArtifactContent>,
    claims: Vec<AssistanceArtifactClaim>,
    review_required: bool,
    #[serde(default)]
    status_detail: Option<String>,
    #[serde(default)]
    affected_request_ids: Vec<String>,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceArtifactsPrepared {
    result_status: String,
    processing_mode: String,
    artifacts: Vec<AssistanceArtifactView>,
    recipient_status: String,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceFeedbackEntry {
    id: String,
    revision: i32,
    decision: String,
    category: Option<String>,
    comment: String,
    created_at: String,
}

#[derive(Deserialize, Serialize, Type)]
pub struct AssistanceFeedbackCreated {
    id: String,
}

async fn assistance_request<T: DeserializeOwned>(
    method: reqwest::Method,
    resource: &[&str],
    query: &[(&str, &str)],
    body: Option<serde_json::Value>,
    key: Option<String>,
) -> Result<T, String> {
    if !cfg!(feature = "enterprise-client")
        || crate::app_policy::current().edition != crate::app_policy::Edition::Enterprise
    {
        return Err("Assistance unavailable for this policy.".into());
    }
    let (session, device) = crate::auth::company_brain_credentials().await?;
    let base = crate::auth::cloud_base_url()?;
    request_company_brain(
        &base,
        &session,
        &device,
        "assistance",
        method,
        resource,
        query,
        body,
        key,
    )
    .await
}

async fn assistance<T: DeserializeOwned>(
    method: reqwest::Method,
    resource: &[&str],
    body: Option<serde_json::Value>,
    key: Option<String>,
) -> Result<T, String> {
    assistance_request(method, resource, &[], body, key).await
}

async fn assistance_empty(
    method: reqwest::Method,
    resource: &[&str],
    key: Option<String>,
) -> Result<(), String> {
    if !cfg!(feature = "enterprise-client")
        || crate::app_policy::current().edition != crate::app_policy::Edition::Enterprise
    {
        return Err("Assistance unavailable for this policy.".into());
    }
    let (session, device) = crate::auth::company_brain_credentials().await?;
    let base = crate::auth::cloud_base_url()?;
    request_company_brain_empty(
        &base,
        &session,
        &device,
        "assistance",
        method,
        resource,
        key,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_consent() -> Result<AssistanceConsent, String> {
    assistance(reqwest::Method::GET, &["consent"], None, None).await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_grant(terms_version: String) -> Result<AssistanceConsent, String> {
    assistance(
        reqwest::Method::POST,
        &["consent"],
        Some(serde_json::json!({"terms_version": terms_version})),
        None,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_create(
    input: serde_json::Value,
    key: String,
) -> Result<AssistanceCreated, String> {
    assistance(reqwest::Method::POST, &["sessions"], Some(input), Some(key)).await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_get(id: String) -> Result<AssistanceSessionView, String> {
    assistance(reqwest::Method::GET, &["sessions", &id], None, None).await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_brief(id: String) -> Result<AssistanceBriefView, String> {
    assistance(
        reqwest::Method::POST,
        &["sessions", &id, "brief"],
        None,
        None,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_clarify(
    id: String,
    input: serde_json::Value,
) -> Result<serde_json::Value, String> {
    assistance(
        reqwest::Method::POST,
        &["sessions", &id, "inputs"],
        Some(input),
        None,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_withdraw_consent() -> Result<AssistanceConsent, String> {
    assistance(reqwest::Method::DELETE, &["consent"], None, None).await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_history(
    offset: Option<u32>,
) -> Result<Vec<AssistanceHistoryEntry>, String> {
    let offset = offset.unwrap_or(0).to_string();
    assistance_request(
        reqwest::Method::GET,
        &["sessions"],
        &[("offset", &offset)],
        None,
        None,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_delete(id: String) -> Result<(), String> {
    assistance_empty(reqwest::Method::DELETE, &["sessions", &id], None).await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_delete_all() -> Result<AssistanceDeleted, String> {
    assistance(reqwest::Method::DELETE, &["sessions"], None, None).await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_start_run(
    id: String,
    key: String,
) -> Result<AssistanceCreated, String> {
    assistance(
        reqwest::Method::POST,
        &["sessions", &id, "runs"],
        None,
        Some(key),
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_get_run(
    id: String,
    run_id: String,
) -> Result<AssistanceRunView, String> {
    let raw: RawAssistanceRun = assistance(
        reqwest::Method::GET,
        &["sessions", &id, "runs", &run_id],
        None,
        None,
    )
    .await?;
    Ok(AssistanceRunView {
        id: raw.id,
        session_id: raw.session_id,
        status: raw.status,
        stage: raw.stage,
        attempt: raw.attempt,
        failure_code: raw.failure_code,
        result_status: raw
            .result
            .as_ref()
            .map(|result| result.result_status.clone()),
        findings: raw.result,
    })
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_cancel_run(id: String, run_id: String) -> Result<(), String> {
    assistance_empty(
        reqwest::Method::POST,
        &["sessions", &id, "runs", &run_id, "cancel"],
        None,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_retry_run(id: String, run_id: String) -> Result<(), String> {
    assistance_empty(
        reqwest::Method::POST,
        &["sessions", &id, "runs", &run_id, "retry"],
        None,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_contacts(query: String) -> Result<Vec<AssistanceContact>, String> {
    assistance_request(
        reqwest::Method::GET,
        &["contacts"],
        &[("query", &query)],
        None,
        None,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_contact_suggestions(
    text: String,
) -> Result<Vec<AssistanceContact>, String> {
    assistance(
        reqwest::Method::POST,
        &["contacts", "suggest"],
        Some(serde_json::json!({"text": text})),
        None,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_prepare_artifacts(
    id: String,
    customer_id: Option<String>,
    recipient_ids: Vec<String>,
) -> Result<AssistanceArtifactsPrepared, String> {
    assistance(
        reqwest::Method::POST,
        &["sessions", &id, "artifacts"],
        Some(serde_json::json!({
            "customer_id": customer_id,
            "recipient_ids": recipient_ids,
        })),
        None,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_get_artifact(
    id: String,
    artifact_id: String,
    revision: Option<i32>,
) -> Result<AssistanceArtifactView, String> {
    let revision = revision.map(|value| value.to_string());
    let query: Vec<(&str, &str)> = revision
        .as_deref()
        .map(|value| vec![("revision", value)])
        .unwrap_or_default();
    assistance_request(
        reqwest::Method::GET,
        &["sessions", &id, "artifacts", &artifact_id],
        &query,
        None,
        None,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_refresh_artifact(
    id: String,
    artifact_id: String,
) -> Result<AssistanceArtifactView, String> {
    assistance(
        reqwest::Method::POST,
        &["sessions", &id, "artifacts", &artifact_id, "refresh"],
        None,
        None,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_edit_artifact(
    id: String,
    artifact_id: String,
    parent_revision: i32,
    paragraphs: Vec<String>,
) -> Result<AssistanceArtifactView, String> {
    assistance(
        reqwest::Method::POST,
        &["sessions", &id, "artifacts", &artifact_id, "edits"],
        Some(serde_json::json!({
            "parent_revision": parent_revision,
            "paragraphs": paragraphs,
        })),
        None,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_feedback(
    id: String,
    artifact_id: String,
    revision: i32,
) -> Result<Vec<AssistanceFeedbackEntry>, String> {
    let revision = revision.to_string();
    assistance_request(
        reqwest::Method::GET,
        &["sessions", &id, "artifacts", &artifact_id, "feedback"],
        &[("revision", &revision)],
        None,
        None,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn company_assistance_submit_feedback(
    id: String,
    artifact_id: String,
    revision: i32,
    decision: String,
    category: Option<String>,
    details: String,
    evidence_ids: Vec<String>,
) -> Result<AssistanceFeedbackCreated, String> {
    assistance(
        reqwest::Method::POST,
        &["sessions", &id, "artifacts", &artifact_id, "feedback"],
        Some(serde_json::json!({
            "revision": revision,
            "decision": decision,
            "category": category,
            "details": details,
            "evidence_ids": evidence_ids,
        })),
        None,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    #[tokio::test]
    #[ignore = "requires a disposable Company Brain gateway and two signed-in fixture employees"]
    async fn signed_in_employees_use_authorized_work_item_passages() {
        let setting = |name| std::env::var(name).unwrap();
        let base = setting("DYSTIL_KNOWLEDGE_TEST_GATEWAY");
        let first_session = setting("DYSTIL_KNOWLEDGE_TEST_FIRST_SESSION");
        let first_device = setting("DYSTIL_KNOWLEDGE_TEST_FIRST_DEVICE");
        let second_session = setting("DYSTIL_KNOWLEDGE_TEST_SECOND_SESSION");
        let second_device = setting("DYSTIL_KNOWLEDGE_TEST_SECOND_DEVICE");
        let matches = request_knowledge::<Vec<CompanyWorkMatch>>(
            &base,
            &first_session,
            &first_device,
            &["work-items"],
            &[("query", "invoice approvals")],
        )
        .await
        .unwrap();
        assert_eq!(matches.len(), 1);
        let id = &matches[0].item.id;
        let details = request_knowledge::<CompanyWorkDetails>(
            &base,
            &first_session,
            &first_device,
            &["work-items", id],
            &[],
        )
        .await
        .unwrap();
        assert_eq!(details.description, matches[0].item.description);
        assert!(details
            .statuses
            .get("deployment")
            .and_then(|entry| entry.status.as_ref())
            .is_none());
        let timeline = request_knowledge::<Vec<CompanyEvidence>>(
            &base,
            &first_session,
            &first_device,
            &["work-items", id, "timeline"],
            &[],
        )
        .await
        .unwrap();
        let event = timeline
            .first()
            .expect("fixture includes a supporting passage");
        let passage = request_knowledge::<CompanyEvidence>(
            &base,
            &first_session,
            &first_device,
            &["evidence", &event.id],
            &[],
        )
        .await
        .unwrap();
        assert_eq!(passage.text, event.text);
        assert!(!passage.text.is_empty());

        let matches = request_knowledge::<Vec<CompanyWorkMatch>>(
            &base,
            &second_session,
            &second_device,
            &["work-items"],
            &[],
        )
        .await
        .unwrap();
        assert!(matches.is_empty());
        let detail = request_knowledge::<CompanyWorkDetails>(
            &base,
            &second_session,
            &second_device,
            &["work-items", id],
            &[],
        )
        .await;
        let evidence = request_knowledge::<CompanyEvidence>(
            &base,
            &second_session,
            &second_device,
            &["evidence", &event.id],
            &[],
        )
        .await;
        for message in [detail.err(), evidence.err()] {
            assert_eq!(
                message.as_deref(),
                Some("This Company Memory resource is unavailable.")
            );
        }
    }

    #[tokio::test]
    async fn employee_requests_keep_credentials_in_headers_and_hide_forbidden_evidence() {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", server.local_addr().unwrap());
        let serve = std::thread::spawn(move || {
            for (session, device, allowed) in [
                ("first-session", "first-device", true),
                ("second-session", "second-device", false),
            ] {
                let (mut stream, _) = server.accept().unwrap();
                stream
                    .set_read_timeout(Some(std::time::Duration::from_secs(3)))
                    .unwrap();
                let request: Vec<_> = BufReader::new(&stream)
                    .lines()
                    .map(Result::unwrap)
                    .take_while(|line| !line.is_empty())
                    .collect();
                assert_eq!(
                    request[0],
                    "GET /v1/knowledge/evidence/item:1:1:0:7 HTTP/1.1"
                );
                assert!(request.contains(&format!("authorization: Bearer {session}")));
                assert!(request.contains(&format!("x-dystil-device-token: {device}")));
                let (status, body) = if allowed {
                    (
                        "200 OK",
                        r#"{"id":"item:1:1:0:7","text":"Passage","provider":"gmail","effective_at":null}"#,
                    )
                } else {
                    ("404 Not Found", "unavailable")
                };
                write!(stream, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        let resource = ["evidence", "item:1:1:0:7"];
        let first = request_knowledge::<CompanyEvidence>(
            &base,
            "first-session",
            "first-device",
            &resource,
            &[],
        )
        .await;
        let second = request_knowledge::<CompanyEvidence>(
            &base,
            "second-session",
            "second-device",
            &resource,
            &[],
        )
        .await;
        serve.join().unwrap();
        assert_eq!(first.unwrap().text, "Passage");
        assert_eq!(
            second.err().as_deref(),
            Some("This Company Memory resource is unavailable.")
        );
    }
}
