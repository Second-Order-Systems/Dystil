---
status: verified
authority: product-requirements
verified_against: Dystil 0c83b5d and Dystil-Memory 321829d
---

# Phase 4A — Dystil Context and Company Brain Pilot

## Problem statement

Employees need help with work already in progress. A customer update can require finding the original request, checking applicable QA and deployment evidence, and determining what can be shared. Dystil's Enterprise home currently opens Ask for a Fix when local Worth Fixing is disabled. Dystil-Memory provides Work Item and assistance services through operator-bound APIs. Phase 4A makes that organizational knowledge available to authorized employees in Dystil Desktop. `apps/dystil/components/dystil/home/home-route.tsx` :: `HomeRoute`; Dystil-Memory `src/dystil_memory/interfaces/http/knowledge.py` :: `knowledge_router`; `src/dystil_memory/interfaces/http/assistance.py` :: `assistance_router`.

## Solution

Make **Context** the default home for eligible Team Mode employees. An employee can describe their objective, paste an email, or attach a Work Item or supported source reference. **Company Memory** lets them search authorized Work Items and inspect exact evidence. Keep **Ask for a Fix** available for explicit automation requests. Settings exposes organization, observation, privacy, and account controls.

Use **Assistance Session** for the private employee task and **Assistance Request** for each independently answerable question within it. A Work Item is the business request reconstructed from evidence. A Verified Customer Contact can be selected as a recipient. Disclosure depends on the Approved Audience for each material claim. Dystil-Memory `CONTEXT.md` :: `Work Item`, `Assistance Request`, `Verified Customer Contact`, `Approved Audience`.

## Pilot acceptance

A newly installed client with zero observations and all capture permissions declined can sign in, search Company Memory, inspect evidence, and complete the authorized assistance workflow, including recipient-approved drafts, internal follow-ups, history, feedback, and deletion. Ask for a Fix remains available. Verify authorized observation and sync independently for participants who enable them. Start the controlled pilot once this workflow, the remediation scenarios in Testing and release verification, and the existing privacy and activation requirements pass.

## User stories

1. As an authorized employee on a fresh installation, I want to open Context and Company Memory after sign-in even if observation is initializing, paused, declined, or unavailable, so I can start work immediately.
2. As an employee, I want to search Work Items and inspect their current state, timeline, responsibilities, dependencies, gaps, and authorized related work, so I can continue work someone else handled.
3. As an employee, I want each citation to open the exact authorized passage, so I can verify the source of a business claim.
4. As an employee, I want to launch a private Assistance Session from a Work Item, a supported source reference, or my own objective, so I can start with the context I have.
5. As an employee, I want to understand assistance data processing before I submit, so I can make an informed choice and still browse Company Memory if I decline.
6. As an employee, I want a pasted email with several questions to produce independently tracked requests, so ambiguity about Excel exports leaves progress on the QA question available.
7. As an employee, I want to select a Work Item Candidate, add clarification, and see what evidence is missing, so I can resolve uncertainty without repeating the entire request.
8. As an employee, I want an internal brief and follow-up even when the knowledge base is empty or the recipient is unverified, so I know what evidence to gather and whom to ask where supported.
9. As an employee, I want to see reported run progress and the completed investigation findings, and be able to cancel, retry, or resume after restart, so I can recover work and see what new evidence changed without duplicate sessions.
10. As an employee, I want to search and confirm verified customer contacts, including consent-gated suggestions from a pasted email, so the draft is checked for the audience I intend.
11. As an employee, I want to review, edit, refresh, and copy eligible drafts without losing unsaved work or copying a draft prepared for a different audience, so I control what I share with a customer.
12. As an employee, I want to reopen previous sessions and drafts and see current access and freshness without starting new processing, so I can safely continue a task after withdrawing consent.
13. As an employee, I want to give private feedback on a specific draft revision, so I can report usefulness or an error without authorizing development reuse.
14. As an employee, I want separate controls for withdrawing consent and deleting one session or all assistance history exhaustively, so I can stop future processing and manage retained work.
15. As an employee, I want to keep using Ask for a Fix, so I can request help automating recurring work.

## Implementation decisions

### Employee access and first use

- Start with a signed-in desktop request that searches Work Items and opens an exact authorized passage. Verify the result with two employees who have different access. Reuse the gateway's existing authentication patterns and Memory's knowledge and assistance services. Resolve device, current employee membership, organization, reader, and operation scopes on the server. Reject caller-supplied identity overrides and keep service and operator credentials server-side.
- Add a server-controlled Company Brain availability check and typed desktop commands and bindings. Keep Community and current Enterprise entry points working. Separate Company Brain onboarding from capture setup. Organization-enforced observation as a condition of access is deferred.
- Require one-time explicit assistance opt-in per employee and organization before the first submission. Explain what is transmitted, where it is stored, who can access it, and how to delete it. Persist the choice across sessions and request fresh consent when the organization or material processing terms change. Each submission requires deliberate action. Pasting alone sends nothing. Contact suggestions that process submitted email text require current consent and are not triggered by pasting alone; manual Verified Customer Contact search remains available without consent. Model processing, desktop observation, and development reuse require their own approval.
- Withdrawal immediately blocks submissions, clarifications, regeneration, and investigation. Cancel queued and running jobs and prevent late publication. Preserve authorized historical sessions in read-only mode under current retention, allow individual and all-history deletion, and maintain Company Memory access. Reopening history reuses stored results and artifacts, rechecks session ownership, current membership, reader access, recipient eligibility, and supporting evidence, and performs no new investigation, evidence-lead search, or model inference. If stored content cannot be validated, withhold only affected claims or requests; for a customer draft, keep independently valid material visible but disable copy until a valid revision is prepared. Renew consent before resuming assistance.

### Company Memory and Context

- Use the existing Work Item knowledge contract for search, details, timeline, related work, exact evidence, and source resolution. Show unknown, conflicting, historical, or stale information according to the evidence. A Friday commitment to send a customer update leaves Friday deployment unconfirmed.
- Use the existing assistance services for session creation, clarification, briefs, investigation, cancellation and retry, deliverable preparation, edits, refresh, feedback, and deletion. Use idempotency for session creation and run start. Add a safe history projection with titles, latest activity, run identifiers and states, and authorized artifact identifiers and revisions. Expose history pagination so older sessions remain reachable. Keep history and draft editing recoverable without storing organizational evidence or draft content in desktop persistence, URLs, telemetry, or logs.
- Execute employee-owned investigations through a hosted Memory worker that claims eligible runs by employee and reader ownership, verifies current organization membership through the gateway or shared identity source, rechecks consent and source authorization before processing and publication, and respects cancellation and lease recovery. Do not reuse an operator identity for employee-owned runs.
- Keep execution states (`queued`, `running`, terminal states), business results (`complete`, `partial`, `blocked`), and artifact eligibility and freshness distinct. Show progress only for backend-reported stages. Render useful partial results and independently answerable requests whenever available. Show completed investigation findings in a separate section with updated facts, discovered evidence, remaining gaps, supporting citations, and follow-up recommendations. Reuse a validated completed result for draft preparation and refresh instead of repeating investigation.
- Verify the workflow with synthetic data before enrollment. Use explicitly approved real Gmail threads, Google Docs, and comments with current reader permissions for the pilot. Deterministic retrieval, investigation, briefs, and drafting are the launch baseline. Optional model processing requires independent approval for the provider, purpose, and evidence. Deterministic assistance and Company Memory remain available during model unavailability.

### Recipients, review, and revocation

- Maintain server-managed Verified Customer Contacts scoped by organization and customer. Let employees search and select recipients. Suggest matches from pasted emails only with current assistance consent and require employee confirmation. Check disclosure for every recipient and material claim. When an intended recipient is unavailable or unverified, offer the authorized internal brief and follow-up and withhold the customer draft. Drafts are for employee review and eligible copying. Create input acknowledgment approvals through a policy rule for an active Approved Audience covering the verified customer and recipient; do not require manual per-session policy edits during the pilot. If no such rule is active, withhold acknowledgment-only drafts.
- Bind copy eligibility to the artifact's validated recipient audience. When selected recipients change, keep the existing revision visible with its bound audience but disable copy and require preparation or validation for the new selection. Revalidate on application focus, session reopening, and immediately before customer draft copy. Recheck recipients and supporting evidence on refresh. Hide affected content as soon as revocation is detected and preserve independently authorized material. Preserve unsaved editor content across focus revalidation, disable copy while edits are dirty, and require save and validation before copy; if the server revision changed, prompt to reload or resolve the conflict. When the server is unreachable, hide the customer draft and disable copy until fresh validation succeeds. Preserve revisions server-side under existing access and retention policy. Clear sensitive state immediately on sign-out or organization switch. An already visible draft may remain on screen until the next revalidation event.
- Treat session deletion and consent withdrawal as separate controls. Verify that deletion prevents pending work, retries, and cached responses from restoring content. Delete-all history must exhaustively process all employee-owned sessions through the deletion lifecycle, with retryable partial failure, and preserve derivative deletion and worker invalidation safeguards. Keep pasted input and feedback private. Development reuse requires separate approval.

## Testing and release verification

Test through normal employee-facing entry points. Use existing desktop frontend and bindings checks, Rust formatting, clippy and targeted capture and sync tests, plus Memory regressions and disposable PostgreSQL migrations. Add focused coverage for the gateway contract, Context home, knowledge search, assistance, evidence, and recipient validation. Verify Community and Enterprise feature builds and exercise fresh installation and upgrade on macOS and Windows.

| Area | Release scenarios |
|---|---|
| Identity and onboarding | Two employees with distinct reader access, including employee-owned investigation runs processed by the hosted worker under each employee's own identity. Removed membership before claim or publication blocks work. Expired credentials, forged identity, and another employee's session. Fresh install with no activity and all capture permissions declined. Separately verify capture opt-in, pause, and approved sync. |
| Knowledge and assistance | Empty knowledge, unavailable connector, network recovery, exact evidence, mismatched and ambiguous Work Items, conflicting or superseded QA, multiple requests, and Friday update versus deployment. Completed investigation findings appear in a separate section with updated facts, discovered evidence, remaining gaps, citations, and follow-up recommendations. Draft preparation and refresh reuse a validated completed result. Verify approved Gmail, Docs, and comments after synthetic scenarios pass. |
| Review and lifecycle | Verified and unverified recipients, material draft edits, late-arriving evidence, stale refresh, restart and artifact recovery, duplicate submissions, cancellation, feedback, and model unavailable or timed out. Changing selected recipients keeps the existing revision visible with its bound audience but disables copy until the new selection validates. Unsaved edits survive focus revalidation and disable copy until saved and validated. Contact suggestions without current consent are rejected. An input acknowledgment approval is created by policy rule for an active Approved Audience without manual per-session policy edits. History load-more reaches older sessions. |
| Privacy and recovery | No network submission on paste, consent decline and withdrawal, retained read-only history, renewed consent, individual and all-history deletion, revocation during a run, and no late publication. Historical run, artifact, and feedback reads after withdrawal start no investigation, evidence-lead search, or model call and withhold only affected claims; a customer draft keeps independently valid material visible with copy disabled. All-history deletion exhausts 0, 1, and 1,001 sessions through the deletion lifecycle and is retryable after partial failure. Test focus, reopen, offline and pre-copy validation, logout, and organization switches. |
| Existing workflow | Ask for a Fix remains usable after Context becomes the default Team Mode home. |

The controlled pilot requires all remediation scenarios above to pass. Desktop history pagination is required before pilot expansion.

## Pilot measurement and expansion

Expansion requires zero observed unauthorized disclosures, zero unsupported critical completion claims, valid supporting evidence for every material business claim, and successful permission revocation, consent withdrawal, and session deletion tests. Existing privacy and activation approvals still apply.

| First-cohort hypothesis | Initial target |
|---|---:|
| Time from sign-in to first useful result | Under 2 minutes |
| Day-one meaningful task completion | 70% |
| Median task preparation time reduction, including human review | 20% |
| Drafts useful with minor edits | 70% |

Use comparable tasks with and without Dystil, including time spent verifying evidence and reviewing the result. Track repeat usage, clarification frequency, and manually opened sources. Report substantive answers separately from acknowledgments and deterministic results separately from model-assisted results.

Expand when mandatory gates pass and employees demonstrate measurable, repeatable value. Extend when results are promising and the sample is insufficient. Revise when employees consistently struggle with relevance, accuracy, or usability. The first cohort establishes the productivity baseline for any later numerical thresholds.

## Out of scope

Organization-enforced observation, live CRM or mail-directory recipient lookup, automatic recipient resolution, real-time revocation notifications, broad organization-wide semantic document search, automated discovery and recommendations, and autonomous customer communication.
