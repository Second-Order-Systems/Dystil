"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  commands,
  type AssistanceArtifactRef,
  type AssistanceArtifactView,
  type AssistanceContact,
  type AssistanceFeedbackEntry,
} from "@/lib/utils/tauri";

const FEEDBACK_CATEGORIES = ["context", "accuracy", "scope", "disclosure", "usefulness", "other"];

function formatFeedbackDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

type CompanyDraftProps = {
  sessionId: string;
  artifacts: AssistanceArtifactRef[];
  granted: boolean;
  suggestionText?: string;
  onChanged?: () => Promise<void> | void;
};

export function CompanyDraft({
  sessionId,
  artifacts,
  granted,
  suggestionText = "",
  onChanged,
}: CompanyDraftProps) {
  const [contactQuery, setContactQuery] = useState("");
  const [contacts, setContacts] = useState<AssistanceContact[] | null>(null);
  const [suggestions, setSuggestions] = useState<AssistanceContact[]>([]);
  const [selected, setSelected] = useState<AssistanceContact[]>([]);
  const [selectionChanged, setSelectionChanged] = useState(false);
  const [artifact, setArtifact] = useState<AssistanceArtifactView | null>(null);
  const [hidden, setHidden] = useState(false);
  const [paragraphs, setParagraphs] = useState<string[]>([]);
  const [conflict, setConflict] = useState<AssistanceArtifactView | null>(null);
  const dirty = JSON.stringify(paragraphs) !== JSON.stringify(artifact?.content?.paragraphs ?? []);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const [recipientStatus, setRecipientStatus] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<AssistanceFeedbackEntry[]>([]);
  const [feedbackDecision, setFeedbackDecision] = useState("accept");
  const [feedbackCategory, setFeedbackCategory] = useState("");
  const [feedbackDetails, setFeedbackDetails] = useState("");
  const [feedbackEvidence, setFeedbackEvidence] = useState("");
  const [feedbackError, setFeedbackError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const lock = useRef(false);

  const applyArtifact = useCallback((view: AssistanceArtifactView) => {
    setArtifact(view);
    setConflict(null);
    setParagraphs(view.content?.paragraphs ?? []);
    setHidden(false);
  }, []);

  async function perform(operation: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await operation();
    } catch (cause) {
      setError(typeof cause === "string" ? cause : "Draft assistance is temporarily unavailable.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    setSelected([]);
    setSelectionChanged(false);
    setContacts(null);
    setRecipientStatus(null);
    setSuggestions([]);
    setFeedback([]);
    setFeedbackDetails("");
    setFeedbackEvidence("");
    setFeedbackError("");
    setError("");
    setNotice("");
  }, [sessionId]);

  const loadFeedback = useCallback(
    async (artifactId: string, revision: number) => {
      try {
        const result = await commands.companyAssistanceFeedback(sessionId, artifactId, revision);
        if (result.status === "error") {
          setFeedback([]);
          setFeedbackError(result.error);
          return;
        }
        setFeedback(result.data);
        setFeedbackError("");
      } catch (cause) {
        setFeedback([]);
        setFeedbackError(typeof cause === "string" ? cause : "Feedback is unavailable.");
      }
    },
    [sessionId],
  );

  const latestDraft = artifacts.find((entry) => entry.kind === "customer_draft");
  useEffect(() => {
    if (!latestDraft) {
      setArtifact(null);
      setParagraphs([]);
      setHidden(false);
      return;
    }
    let active = true;
    void (async () => {
      try {
        const result = await commands.companyAssistanceGetArtifact(
          sessionId,
          latestDraft.id,
          latestDraft.revision,
        );
        if (!active) return;
        if (result.status === "error") {
          setArtifact(null);
          setParagraphs([]);
          setHidden(true);
          setError(result.error);
          return;
        }
        applyArtifact(result.data);
      } catch (cause) {
        if (!active) return;
        setArtifact(null);
        setParagraphs([]);
        setHidden(true);
        setError(typeof cause === "string" ? cause : "Draft is unavailable.");
      }
    })();
    return () => {
      active = false;
    };
  }, [sessionId, latestDraft?.id, latestDraft?.revision, applyArtifact]);

  const artifactId = artifact?.id;
  const artifactRevision = artifact?.revision;
  useEffect(() => {
    if (!artifactId || artifactRevision === undefined) {
      setFeedback([]);
      setFeedbackError("");
      return;
    }
    setFeedback([]);
    setFeedbackDetails("");
    setFeedbackEvidence("");
    void loadFeedback(artifactId, artifactRevision);
  }, [artifactId, artifactRevision, loadFeedback]);

  useEffect(() => {
    const text = suggestionText.trim();
    if (!granted || !text) {
      setSuggestions([]);
      return;
    }
    let active = true;
    void (async () => {
      try {
        const result = await commands.companyAssistanceContactSuggestions(text);
        if (active && result.status === "ok") setSuggestions(result.data);
      } catch {
        // Suggestions are optional; manual contact search remains available.
      }
    })();
    return () => {
      active = false;
    };
  }, [granted, suggestionText]);

  const revalidate = useCallback(async () => {
    if (!artifact) return;
    try {
      const result = await commands.companyAssistanceGetArtifact(
        sessionId,
        artifact.id,
        dirtyRef.current ? null : artifact.revision,
      );
      if (result.status === "error") throw result.error;
      const view = result.data;
      if (dirtyRef.current) {
        if (view.content && ["review_ready", "needs_review"].includes(view.validation_status)) {
          if (view.revision !== artifact.revision || view.context_version !== artifact.context_version) {
            setConflict(view);
          } else if (!artifact.content) {
            setArtifact(view);
          }
          setHidden(false);
        } else if (view.content && view.validation_status === "stale") {
          setConflict(view);
          setHidden(false);
        } else if (!view.content) {
          setArtifact(view);
          setConflict(null);
          setHidden(true);
        } else {
          applyArtifact(view);
        }
      } else {
        applyArtifact(view);
      }
      setError("");
      await loadFeedback(view.id, view.revision);
    } catch (cause) {
      if (artifact.kind === "customer_draft") {
        setHidden(true);
      }
      setFeedback([]);
      setFeedbackError("");
      setError(typeof cause === "string" ? cause : "Could not revalidate this document.");
    }
  }, [applyArtifact, artifact, loadFeedback, sessionId]);

  useEffect(() => {
    if (!artifact) return;
    const onFocus = () => {
      void revalidate();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [artifact, revalidate]);

  async function searchContacts() {
    await perform(async () => {
      const result = await commands.companyAssistanceContacts(contactQuery);
      if (result.status === "error") throw result.error;
      setContacts(result.data);
    });
  }

  function confirmContact(contact: AssistanceContact) {
    if (selected.some((entry) => entry.id === contact.id)) return;
    setSelectionChanged(true);
    if (selected.length > 0 && selected[0].customer_id !== contact.customer_id) {
      setNotice("A customer draft has one customer audience; the previous recipient was cleared.");
      setSelected([contact]);
      return;
    }
    setSelected([...selected, contact]);
  }

  function removeContact(id: string) {
    setSelectionChanged(true);
    setSelected((current) => current.filter((entry) => entry.id !== id));
  }

  async function prepareDocuments() {
    await perform(async () => {
      const customerId = selected[0]?.customer_id ?? null;
      const result = await commands.companyAssistancePrepareArtifacts(
        sessionId,
        customerId,
        selected.map((entry) => entry.id),
      );
      if (result.status === "error") throw result.error;
      setRecipientStatus(result.data.recipient_status);
      const draft = result.data.artifacts.find((entry) => entry.kind === "customer_draft");
      const internal = result.data.artifacts.find((entry) => entry.kind === "internal_brief");
      if (draft) applyArtifact(draft);
      else if (internal) applyArtifact(internal);
      else {
        setArtifact(null);
        setParagraphs([]);
      }
      setNotice(
        result.data.recipient_status === "verified"
          ? "Documents prepared."
          : selected.length === 0
            ? "Internal documents prepared. Confirm a verified contact to prepare a customer draft."
            : "Recipient verification is required; internal documents remain available.",
      );
      await onChanged?.();
    });
  }

  async function openArtifact(ref: AssistanceArtifactRef) {
    if (ref.kind === "customer_draft") setHidden(true);
    setFeedback([]);
    setFeedbackError("");
    await perform(async () => {
      const result = await commands.companyAssistanceGetArtifact(
        sessionId,
        ref.id,
        ref.revision,
      );
      if (result.status === "error") throw result.error;
      applyArtifact(result.data);
    });
  }

  async function submitFeedback() {
    if (!artifact || !granted) return;
    await perform(async () => {
      const evidenceIds = feedbackEvidence
        .split(/[\s,]+/)
        .map((entry) => entry.trim())
        .filter(Boolean);
      const result = await commands.companyAssistanceSubmitFeedback(
        sessionId,
        artifact.id,
        artifact.revision,
        feedbackDecision,
        feedbackCategory || null,
        feedbackDetails.trim(),
        evidenceIds,
      );
      if (result.status === "error") throw result.error;
      await loadFeedback(artifact.id, artifact.revision);
      setFeedbackDetails("");
      setFeedbackEvidence("");
      setNotice(`Private feedback saved for revision ${artifact.revision}.`);
    });
  }

  async function saveRevision() {
    if (!artifact || artifact.kind !== "customer_draft" || !granted || conflict || hidden) return;
    await perform(async () => {
      const result = await commands.companyAssistanceEditArtifact(
        sessionId,
        artifact.id,
        artifact.revision,
        paragraphs,
      );
      if (result.status === "error") throw result.error;
      applyArtifact(result.data);
      setNotice(
        result.data.validation_status === "needs_review"
          ? "Revision saved and held for review."
          : "Revision saved.",
      );
      await onChanged?.();
    });
  }

  async function refreshArtifact() {
    if (!artifact || !granted) return;
    await perform(async () => {
      const result = await commands.companyAssistanceRefreshArtifact(sessionId, artifact.id);
      if (result.status === "error") throw result.error;
      applyArtifact(result.data);
      setNotice("Revision refreshed from the current authorized context.");
      await onChanged?.();
    });
  }

  function matchesRecipients(view: AssistanceArtifactView) {
    if (!selectionChanged) return true;
    const recipients = view.audience.recipient_ids ?? [];
    return selected.length === recipients.length &&
      selected[0]?.customer_id === view.audience.customer_id &&
      selected.every((entry) => recipients.includes(entry.id));
  }

  const copyReady = Boolean(
    artifact?.kind === "customer_draft" && !hidden && !dirty && !conflict &&
    matchesRecipients(artifact) && artifact.validation_status === "review_ready" &&
    artifact.content?.paragraphs?.length,
  );

  async function copyDraft() {
    if (!artifact || !copyReady || busy) return;
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await commands.companyAssistanceGetArtifact(
        sessionId,
        artifact.id,
        artifact.revision,
      );
      if (result.status === "error") throw result.error;
      const view = result.data;
      applyArtifact(view);
      if (!matchesRecipients(view) || view.validation_status !== "review_ready" || !view.content?.paragraphs?.length) {
        setNotice("Copy is unavailable until a review-ready revision passes fresh validation.");
        return;
      }
      if (!navigator.clipboard) throw "Clipboard is unavailable.";
      await navigator.clipboard.writeText(view.content.paragraphs.join("\n\n"));
      setNotice("Draft copied.");
    } catch (cause) {
      setHidden(true);
      setError(typeof cause === "string" ? cause : "Could not validate the draft before copying.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const isCustomerDraft = artifact?.kind === "customer_draft";


  return (
    <section aria-label="Customer drafts and internal documents" className="space-y-3 rounded-xl border border-line-2b bg-paper p-4">
      <h3 className="font-medium">Artifact eligibility</h3>
      {artifacts.length === 0 ? (
        <p>No artifacts prepared yet.</p>
      ) : (
        <ul className="space-y-1">
          {artifacts.map((ref) => (
            <li key={`${ref.id}:${ref.revision}`}>
              <Button
                variant="outline"
                aria-pressed={artifact?.id === ref.id && artifact.revision === ref.revision}
                onClick={() => void openArtifact(ref)}
              >
                {ref.kind.replaceAll("_", " ")} · revision {ref.revision} ·{" "}
                {ref.validation_status.replaceAll("_", " ")}
              </Button>
            </li>
          ))}
        </ul>
      )}

      <section aria-label="Pilot contacts" className="space-y-3 rounded-lg border border-line-2b bg-recessed p-4">
        <h4 className="font-medium">Verified pilot contacts</h4>
        <p>Search or explicitly confirm a suggested contact before preparing a customer draft.</p>
        <div className="flex flex-wrap gap-2">
          <Input
            aria-label="Contact search"
            value={contactQuery}
            onChange={(event) => setContactQuery(event.target.value)}
            placeholder="Name, email, or customer"
          />
          <Button variant="outline" disabled={busy} onClick={() => void searchContacts()}>
            Search contacts
          </Button>
        </div>
        {contacts && (
          contacts.length === 0 ? (
            <p>No active pilot contacts matched.</p>
          ) : (
            <ul className="space-y-1">
              {contacts.map((contact) => (
                <li key={contact.id} className="flex flex-wrap items-center gap-2">
                  <span>
                    {contact.name}
                    {contact.email ? ` · ${contact.email}` : ""} · {contact.customer_id}
                  </span>
                  <Button
                    variant="outline"
                    disabled={busy || selected.some((entry) => entry.id === contact.id)}
                    onClick={() => confirmContact(contact)}
                  >
                    Use contact
                  </Button>
                </li>
              ))}
            </ul>
          )
        )}
        {suggestions.length > 0 && (
          <div className="space-y-1">
            <h5 className="font-medium">Suggested from submitted email</h5>
            <ul className="space-y-1">
              {suggestions.map((contact) => (
                <li key={contact.id} className="flex flex-wrap items-center gap-2">
                  <span>
                    {contact.name}
                    {contact.email ? ` · ${contact.email}` : ""} · {contact.customer_id}
                  </span>
                  <Button
                    variant="outline"
                    disabled={busy || selected.some((entry) => entry.id === contact.id)}
                    onClick={() => confirmContact(contact)}
                  >
                    Confirm suggested contact
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {selected.length > 0 && (
          <div className="space-y-1">
            <h5 className="font-medium">Confirmed recipients</h5>
            <ul className="space-y-1">
              {selected.map((contact) => (
                <li key={contact.id} className="flex flex-wrap items-center gap-2">
                  <span>
                    {contact.name} · {contact.email ?? contact.id}
                  </span>
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => removeContact(contact.id)}
                  >
                    Remove {contact.name}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <Button disabled={busy || !granted} onClick={() => void prepareDocuments()}>
          Prepare documents
        </Button>
        {!granted && (
          <p>Renew assistance consent to prepare, edit, or refresh documents. Saved revisions remain readable.</p>
        )}
        {recipientStatus && <p>Recipient status · {recipientStatus.replaceAll("_", " ")}</p>}
      </section>

      {artifact && (
        <section aria-label="Selected document" className="space-y-2 rounded-lg border border-line-2b bg-recessed p-3">
          <div className="flex flex-wrap justify-between gap-2">
            <h4 className="font-medium">
              {artifact.kind.replaceAll("_", " ")} · revision {artifact.revision}
            </h4>
            <span>{artifact.validation_status.replaceAll("_", " ")}</span>
          </div>
          {artifact.status_detail && <p>{artifact.status_detail}</p>}
          {artifact.kind === "customer_draft" && hidden && (
            <div className="space-y-2">
              <p>Draft hidden until fresh validation succeeds.</p>
              <Button variant="outline" disabled={busy} onClick={() => void revalidate()}>
                Recheck draft
              </Button>
            </div>
          )}
          {artifact.kind === "customer_draft" && !hidden && artifact.content && (
            <>
              {artifact.audience.customer_id && (
                <p>
                  Audience · {artifact.audience.customer_id} ·{" "}
                  {artifact.audience.recipient_ids?.join(", ")}
                </p>
              )}
              {artifact.content.answer_status && (
                <p>Answer status · {artifact.content.answer_status}</p>
              )}
              <div className="space-y-2">
                {(artifact.content.paragraphs ?? []).map((_, index) => (
                  <label key={index} className="block">
                    Paragraph {index + 1}
                    <Textarea
                      aria-label={`Draft paragraph ${index + 1}`}
                      value={paragraphs[index] ?? ""}
                      disabled={!granted || busy}
                      onChange={(event) =>
                        setParagraphs((current) =>
                          current.map((entry, position) =>
                            position === index ? event.target.value : entry,
                          ),
                        )
                      }
                    />
                  </label>
                ))}
              </div>
              {artifact.content.unsupported_paragraphs &&
                artifact.content.unsupported_paragraphs.length > 0 && (
                  <p>
                    Unsupported paragraphs ·{" "}
                    {artifact.content.unsupported_paragraphs
                      .map((index) => index + 1)
                      .join(", ")}
                    . This revision is held for review.
                  </p>
                )}
              {artifact.content.missing_qualification && (
                <p>The required qualification is missing. This revision is held for review.</p>
              )}
              {conflict && <div role="alert">
                <p>The server draft changed. Reload the server revision to discard your unsaved wording and continue.</p>
                <Button variant="outline" onClick={() => applyArtifact(conflict)}>Reload server revision</Button>
              </div>}
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={busy || !granted || Boolean(conflict)} onClick={() => void saveRevision()}>
                  Save revision
                </Button>
                <Button variant="outline" disabled={busy || !granted} onClick={() => void refreshArtifact()}>
                  Refresh draft
                </Button>
              </div>
            </>
          )}
          {artifact.kind === "customer_draft" && !hidden && !artifact.content && (
            <p>Draft content withheld.</p>
          )}
          {artifact.kind === "customer_draft" && (
            <Button disabled={busy || !copyReady} onClick={() => void copyDraft()}>
              Copy draft
            </Button>
          )}
          {(artifact.kind !== "customer_draft" || !hidden) && (
            <section aria-label="Revision feedback" className="space-y-2 rounded-lg border border-line-2b bg-recessed p-3">
              <h5 className="font-medium">Private feedback · revision {artifact.revision}</h5>
              <p>
                Feedback stays private to this session revision. It is not customer delivery and does
                not approve development reuse; development use requires separate approval.
              </p>
              {feedbackError && <p role="alert">{feedbackError}</p>}
              {feedback.length === 0 ? (
                <p>No feedback recorded for this revision.</p>
              ) : (
                <ul className="space-y-1">
                  {feedback.map((entry) => (
                    <li key={entry.id}>
                      {entry.decision.replaceAll("_", " ")}
                      {entry.category ? ` · ${entry.category}` : ""}
                      {entry.comment ? ` · ${entry.comment}` : ""} · {formatFeedbackDate(entry.created_at)}
                    </li>
                  ))}
                </ul>
              )}
              <div className="space-y-2">
                <label className="block">
                  Feedback decision
                  <select
                    aria-label="Feedback decision"
                    className="mt-1 block w-full rounded-lg border border-line-2c bg-paper p-2"
                    value={feedbackDecision}
                    disabled={busy}
                    onChange={(event) => setFeedbackDecision(event.target.value)}
                  >
                    <option value="accept">Accept</option>
                    <option value="edit">Edited</option>
                    <option value="reject">Reject</option>
                    <option value="correction">Correction proposal</option>
                  </select>
                </label>
                <label className="block">
                  Feedback category
                  <select
                    aria-label="Feedback category"
                    className="mt-1 block w-full rounded-lg border border-line-2c bg-paper p-2"
                    value={feedbackCategory}
                    disabled={busy}
                    onChange={(event) => setFeedbackCategory(event.target.value)}
                  >
                    <option value="">No category</option>
                    {FEEDBACK_CATEGORIES.map((category) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                  </select>
                </label>
                {feedbackDecision === "correction" && (
                  <label className="block">
                    Supporting evidence IDs
                    <Input
                      aria-label="Feedback evidence IDs"
                      value={feedbackEvidence}
                      disabled={busy}
                      placeholder="Comma-separated evidence IDs"
                      onChange={(event) => setFeedbackEvidence(event.target.value)}
                    />
                  </label>
                )}
                <label className="block">
                  Feedback details
                  <Textarea
                    aria-label="Feedback details"
                    value={feedbackDetails}
                    maxLength={4000}
                    disabled={busy}
                    onChange={(event) => setFeedbackDetails(event.target.value)}
                  />
                </label>
                <Button
                  variant="outline"
                  disabled={
                    busy ||
                    !granted ||
                    (feedbackDecision === "correction" &&
                      (!feedbackDetails.trim() || !feedbackEvidence.trim()))
                  }
                  onClick={() => void submitFeedback()}
                >
                  Submit feedback
                </Button>
                {!granted && (
                  <p>Renew assistance consent to submit feedback. Saved feedback remains readable.</p>
                )}
              </div>
            </section>
          )}
          {artifact.kind === "internal_brief" &&
            artifact.content?.requests?.map((request) => (
              <article key={request.id} className="space-y-1">
                <h5 className="font-medium">{request.objective}</h5>
                <p>{request.status}</p>
                {request.facts.map((fact, index) => (
                  <p key={index}>
                    {fact.aspect} · {fact.state} · {fact.knowledge_state} · {fact.applicability}
                  </p>
                ))}
                {request.gaps.map((gap, index) => (
                  <p key={index}>{gap.suggested_action}</p>
                ))}
                {request.followups.map((followup, index) => (
                  <p key={index}>
                    Follow-up · {followup.recipient ?? "Recipient unconfirmed"} · {followup.question}
                  </p>
                ))}
              </article>
            ))}
          {artifact.kind === "internal_followup" &&
            artifact.content?.questions?.map((followup, index) => (
              <p key={index}>
                Follow-up · {followup.recipient ?? "Recipient unconfirmed"} · {followup.question}
              </p>
            ))}
        </section>
      )}

      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {busy && <p role="status">Working on documents…</p>}
    </section>
  );
}
