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
} from "@/lib/utils/tauri";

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
  const [artifact, setArtifact] = useState<AssistanceArtifactView | null>(null);
  const [hidden, setHidden] = useState(false);
  const [paragraphs, setParagraphs] = useState<string[]>([]);
  const [recipientStatus, setRecipientStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const lock = useRef(false);

  const applyArtifact = useCallback((view: AssistanceArtifactView) => {
    setArtifact(view);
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
    setContacts(null);
    setRecipientStatus(null);
    setSuggestions([]);
    setError("");
    setNotice("");
  }, [sessionId]);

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

  useEffect(() => {
    const text = suggestionText.trim();
    if (!text) {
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
  }, [suggestionText]);

  const revalidate = useCallback(async () => {
    if (!artifact) return;
    try {
      const result = await commands.companyAssistanceGetArtifact(
        sessionId,
        artifact.id,
        artifact.revision,
      );
      if (result.status === "error") throw result.error;
      applyArtifact(result.data);
      setError("");
    } catch (cause) {
      if (artifact.kind === "customer_draft") {
        setHidden(true);
        setParagraphs([]);
      }
      setError(typeof cause === "string" ? cause : "Could not revalidate this document.");
    }
  }, [applyArtifact, artifact, sessionId]);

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
    if (selected.length > 0 && selected[0].customer_id !== contact.customer_id) {
      setNotice("A customer draft has one customer audience; the previous recipient was cleared.");
      setSelected([contact]);
      return;
    }
    setSelected([...selected, contact]);
  }

  function removeContact(id: string) {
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

  async function saveRevision() {
    if (!artifact || artifact.kind !== "customer_draft" || !granted) return;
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

  async function copyDraft() {
    if (!artifact || artifact.kind !== "customer_draft" || hidden || busy) return;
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
      if (view.validation_status !== "review_ready" || !view.content?.paragraphs?.length) {
        setNotice("Copy is unavailable until a review-ready revision passes fresh validation.");
        return;
      }
      if (!navigator.clipboard) throw "Clipboard is unavailable.";
      await navigator.clipboard.writeText(view.content.paragraphs.join("\n\n"));
      setNotice("Draft copied.");
    } catch (cause) {
      setHidden(true);
      setParagraphs([]);
      setError(typeof cause === "string" ? cause : "Could not validate the draft before copying.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const isCustomerDraft = artifact?.kind === "customer_draft";
  const copyReady = Boolean(
    isCustomerDraft &&
      !hidden &&
      artifact?.validation_status === "review_ready" &&
      artifact.content?.paragraphs?.length,
  );

  return (
    <section aria-label="Customer drafts and internal documents" className="space-y-3 rounded border p-3">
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

      <section aria-label="Pilot contacts" className="space-y-2">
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
        <section aria-label="Selected document" className="space-y-2 rounded border p-2">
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
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={busy || !granted} onClick={() => void saveRevision()}>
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
