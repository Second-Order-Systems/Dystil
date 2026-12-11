---
status: verified
authority: product-decision
verified_against: 98a3e57
verified_on: 2026-12-11
---

# Worth Fixing across separate Steward runs

Product requirements for [Dystil issue #19](https://github.com/Second-Order-Systems/Dystil/issues/19). The requirements below describe the proposed v1 behavior. The current behavior and replay results are recorded under Further Notes.

## Problem Statement

A user receives an email asking when `ORDER-142` will arrive, looks up the order in a spreadsheet later, and replies with the date. If Worth Fixing evaluates the request before the lookup and reply happen, the later evaluation can lose the original request. The user did the same work either way, but the evidence available to Worth Fixing depends on when it ran.

Intervening activity can widen the gap between steps. A nearby order may also share the same delivery date, so grouping by time or date can connect the wrong request to the reply.

## Solution

When Steward evaluates a new observation containing an explicit reference such as `ORDER-142`, retrieve a few recent observations containing the same reference that were evaluated earlier and left unused. Supply the matching historical observation and the cited excerpt that supports that specific order. Steward can then judge whether the request, lookup, and reply form one occurrence. Any Worth Fixing card remains subject to the existing credibility and eligibility checks.

## User Stories

1. As a Worth Fixing user, I want an earlier email request to be considered when I later look up the same order, so that the workflow can be discovered across apps and evaluation runs.
2. As a user who switches between tasks, I want unrelated activity between those steps to have little effect on whether Worth Fixing connects them, so that discovery reflects how I work.
3. As a user who handles several orders, I want two orders with the same delivery date to remain separate, so that the workflow reflects the correct request and reply.
4. As a user whose inbox shows several requests at once, I want the matched order backed by its own cited excerpt, so that a multi-order observation does not imply every request belongs to one occurrence.
5. As a user who leaves an unfinished reply open, I want Worth Fixing to preserve the distinction between a draft and a sent message, so that it represents the outcome accurately.
6. As a user whose evaluation is interrupted, I want a retry to use the same available evidence and count the occurrence once, so that retries do not inflate recurrence.
7. As a user who removes captured history, I want the historical lookup to respect that removal, so that deleted activity cannot return as evidence for a new occurrence.
8. As a user reviewing a suggested workflow, I want the existing evidence and eligibility criteria to apply, so that recovering an earlier step does not automatically surface a suggestion.

## Implementation Decisions

1. **Retrieval triggers.** Extract supported explicit identifiers from pending observation statements. Normalize only variants that preserve the identifier's meaning, such as case for an order or ticket key. Match complete identifiers, so `ORDER-142` can match `order-142` and cannot match `ORDER-1420` or bare `142`. Dates, amounts, and names are insufficient triggers. Use cited evidence to support an existing match. Discovering new identifiers in those excerpts is a future extension.
2. **Historical selection.** Look back seven days from the triggering observation's activity timestamp and select up to five historical observations per matching identifier. Eligible history was evaluated by Steward and is unused in recorded occurrences. Prefer evidence of distinct steps over repeated views and use stable ordering for ties. Deduplicate observations matched through multiple identifiers and cap the total historical context per job. Set the total cap during implementation against the current prompt budget.
3. **Grounding.** Supply the matched historical observation with the relevant, still-admitted cited excerpt and its evidence reference. For a multi-identifier observation, include the excerpt for the matched identifier and omit unrelated excerpts. An ambiguous excerpt can inform interpretation, but it leaves the uncertain relationship unresolved. A shared identifier authorizes retrieval. Steward still has to assess whether the steps belong together.
4. **Job ownership and recovery.** Pending observations continue to form the job's owned work. Store the selected historical context and evidence references with the frozen job input. A retry uses that selection if the evidence remains eligible under the current history and privacy rules. Existing jobs without historical context remain recoverable.
5. **Reconciliation.** A new occurrence that uses historical context must include at least one observation owned by the current job. Allow citations only to the job's owned observations or its selected historical observations and their permitted evidence. Preserve overlap and idempotency checks. Previously recorded occurrences stay outside the scope of this recovery path.
6. **Privacy and presentation.** Match identifiers locally and apply the existing policy for the configured Steward provider to any selected excerpts. Respect deletion, sensitivity, and evidence admission on retrieval and reuse. Preserve the existing finding credibility, eligibility, and Home behavior. This change adds evidence to Steward's existing evaluation.

## Testing Decisions

Test the packet Steward receives and the occurrence it can persist. Use the existing mock-runtime and isolated SQLite patterns for deterministic regressions. Use the capture backfill and configured model for a separate synthetic replay.

| Scenario | Expected result |
|---|---|
| Run 1 evaluates the `ORDER-142` request without recording an occurrence. Run 2 receives the lookup and sent reply. | The second packet includes the earlier request, and reconciliation can persist one occurrence citing the request, lookup, and reply. |
| `ORDER-143` shares the delivery date and `ORDER-1420` shares the identifier prefix. | Neither is retrieved on the `ORDER-142` match. If a shared observation cites multiple orders, historical evidence included for `ORDER-142` is specific to that order. |
| Many matches fall before, inside, and after the lookback window. | Retrieval respects the activity-time boundary and both context limits. Repeated views do not crowd out distinct supported steps. |
| The earlier observation has already been used, or its matching excerpt was deleted or is ineligible. | The observation or excerpt is excluded from the new occurrence as applicable. Retrying a frozen job cannot reintroduce deleted evidence. |
| The model cites evidence outside the packet, proposes a historical-only occurrence, or the same job is retried. | Invalid citations and historical-only occurrences are rejected. Retrying the same job does not add another occurrence. |
| The workflow ends with a draft or lacks observable outcome evidence. | Steward cannot claim a sent reply from that evidence, and the existing checks continue to govern finding eligibility. |

**Release criterion.** Pass the deterministic regression and replay the order workflow through the current Explorer and updated Steward in separate batches and runs. The replay must produce an evidence-backed `ORDER-142` occurrence without attaching the same-date distractor. A visible Worth Fixing card is optional for this fixture.

## Out of Scope

- Frame grouping before Explorer, Explorer prompt or schema changes, and lookup of identifiers that appear only in cited evidence.
- Semantic similarity, embeddings, and linkage driven by weak values such as dates or amounts.
- Updating or reopening existing occurrences, changing history retention defaults, or changing the Worth Fixing UI and thresholds.
- Creating or executing cross-app automations from the recovered occurrence.

## Further Notes

- **Current behavior.** Explorer builds its request from evidence in the current batch. Steward selects pending observations and bounded opportunity memory. A prior job's association with an observation excludes that observation from the pending query. The current reconciliation path restricts occurrence observations to those owned by the job. See `crates/dystil-insights/src/engine.rs :: run_explorer_batch_inner()` and `run_steward_wake_inner()`, and `crates/dystil-insights/src/store.rs :: pending_observations()`, `steward_memory()`, and `apply_reconciliation_inner()`.
- **Baseline replay.** A synthetic order fixture was replayed through the current Explorer and Steward using the capture backfill. Explorer preserved exact IDs and their dates in both the combined and date-split runs. The combined run produced one finding. The split run kept the two incoming requests in one observation, omitted that observation from the second Steward packet's direct observation list, and produced two watching opportunities with no finding. The first split run already recorded an occurrence, so this baseline does not exercise the v1 case of recovering an unused observation. The date split forced two runs without testing a full 200-record boundary.
- **Follow-up signal.** Track cases where an explicit identifier is visible in the admitted evidence and absent from the observation statement. Use those misses to decide whether to extract identifiers from evidence in a later release.
