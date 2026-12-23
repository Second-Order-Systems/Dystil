"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CompanyDraft } from "./company-draft";
import {
  commands, type AssistanceConsent, type AssistanceSessionView,
  type AssistanceBriefView, type AssistanceHistoryEntry, type AssistanceRunView,
  type CompanyEvidence,
} from "@/lib/utils/tauri";

function formatActivity(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function CompanyContext({ workItemId, workItemTitle }: { workItemId?: string; workItemTitle?: string } = {}) {
  const [text, setText] = useState("");
  const [purpose, setPurpose] = useState("reconstruct_context");
  const [source, setSource] = useState({ provider: "", connection_id: "", source_id: "" });
  const [showSource, setShowSource] = useState(false);
  const [isEmail, setIsEmail] = useState(false);
  const [consent, setConsent] = useState<AssistanceConsent | null>(null);
  const [consentPrompt, setConsentPrompt] = useState(false);
  const [nextHistoryOffset, setNextHistoryOffset] = useState<number | null>(null);
  const [history, setHistory] = useState<AssistanceHistoryEntry[]>([]);
  const [session, setSession] = useState<AssistanceSessionView | null>(null);
  const [brief, setBrief] = useState<AssistanceBriefView | null>(null);
  const [run, setRun] = useState<AssistanceRunView | null>(null);
  const [clarification, setClarification] = useState("");
  const [requestId, setRequestId] = useState("");
  const [candidate, setCandidate] = useState("");
  const [candidateNames, setCandidateNames] = useState<Record<string, string>>({});
  const [passage, setPassage] = useState<CompanyEvidence | null>(null);
  const [draftSuggestion, setDraftSuggestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [error, setError] = useState("");
  const retry = useRef<{ input: string; key: string } | null>(null);
  const runRetry = useRef<{ sessionId: string; key: string } | null>(null);
  const lock = useRef(false);

  async function runOperation(operation: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try { await operation(); } catch (cause) {
      setError(typeof cause === "string" ? cause : "Assistance is temporarily unavailable.");
    } finally { lock.current = false; setBusy(false); }
  }

  async function refreshHistory() {
    const result = await commands.companyAssistanceHistory(null);
    if (result.status === "error") throw result.error;
    setHistory(result.data);
    setNextHistoryOffset(result.data.length === 20 ? 20 : null);
  }

  async function inspectRun(sessionId: string, runId: string) {
    const result = await commands.companyAssistanceGetRun(sessionId, runId);
    if (result.status === "error") throw result.error;
    setRun(result.data);
  }

  async function refreshSession(sessionId: string) {
    const result = await commands.companyAssistanceGet(sessionId);
    if (result.status === "error") throw result.error;
    setSession(result.data);
  }

  async function openSession(id: string, granted: boolean, active?: () => boolean) {
    const result = await commands.companyAssistanceGet(id);
    if (result.status === "error") throw result.error;
    if (active && !active()) return;
    setSession(result.data);
    setBrief(null);
    setRun(null);
    setPassage(null);
    setClarification("");
    setCandidate("");
    setRequestId("");
    const names: Record<string, string> = {};
    for (const request of result.data.requests) {
      for (const candidateId of request.candidate_ids) {
        const item = await commands.companyWorkGet(candidateId);
        if (item.status === "ok") names[candidateId] = item.data.description;
      }
    }
    if (active && !active()) return;
    setCandidateNames(names);
    const latestRun = result.data.runs?.[0];
    if (latestRun) await inspectRun(id, latestRun.id);
    if (!granted) return;
    const output = await commands.companyAssistanceBrief(id);
    if (output.status === "error") throw output.error;
    if (active && !active()) return;
    setBrief(output.data);
  }

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [consentResult, historyResult] = await Promise.all([
          commands.companyAssistanceConsent(),
          commands.companyAssistanceHistory(null),
        ]);
        if (!active) return;
        if (consentResult.status === "error") throw consentResult.error;
        setConsent(consentResult.data);
        if (historyResult.status === "error") throw historyResult.error;
        setHistory(historyResult.data);
        setNextHistoryOffset(historyResult.data.length === 20 ? 20 : null);
        if (historyResult.data.length > 0) {
          await openSession(historyResult.data[0].id, consentResult.data.granted, () => active);
        }
      } catch (cause) {
        if (active) setError(typeof cause === "string" ? cause : "Could not restore assistance history.");
      } finally {
        if (active) setRestoring(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const sessionId = session?.id;
  const runId = run?.id;
  const runActive = run?.status === "queued" || run?.status === "running";
  useEffect(() => {
    if (!sessionId || !runId || !runActive || !consent?.granted) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const result = await commands.companyAssistanceGetRun(sessionId, runId);
          if (cancelled || result.status === "error") return;
          setRun(result.data);
          if (result.data.status !== "queued" && result.data.status !== "running") {
            const refreshed = await commands.companyAssistanceGet(sessionId);
            if (!cancelled && refreshed.status === "ok") setSession(refreshed.data);
          }
        } catch {
          // Keep the last reported state; the next poll retries.
        }
      })();
    }, 2000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [consent?.granted, runActive, runId, sessionId]);

  async function submit() {
    const current = await commands.companyAssistanceConsent();
    if (current.status === "error") throw current.error;
    setConsent(current.data);
    if (!current.data.granted) {
      setConsentPrompt(true);
      return;
    }
    setConsentPrompt(false);
    const input = {
      objective: purpose,
      ...(text.trim() ? { [isEmail ? "customer_email" : "request"]: text.trim() } : {}),
      ...(workItemId ? { work_item_id: workItemId } : {}),
      ...(showSource ? { source } : {}),
    };
    const serialized = JSON.stringify(input);
    if (retry.current?.input !== serialized) retry.current = { input: serialized, key: crypto.randomUUID() };
    const created = await commands.companyAssistanceCreate(input, retry.current.key);
    if (created.status === "error") throw created.error;
    retry.current = null;
    setDraftSuggestion(isEmail ? text.trim() : "");
    await openSession(created.data.id, true);
    await refreshHistory();
  }

  async function clarify() {
    if (!session) return;
    setBrief(null);
    setPassage(null);
    const result = await commands.companyAssistanceClarify(session.id, {
      request_id: requestId || null, text: clarification.trim() || "Select this Work Item.",
      work_item_id: candidate || null,
    });
    if (result.status === "error") throw result.error;
    setClarification("");
    setCandidate("");
    await openSession(session.id, true);
    await refreshHistory();
  }

  async function renewConsent() {
    if (!consent) return;
    const result = await commands.companyAssistanceGrant(consent.terms_version);
    if (result.status === "error") throw result.error;
    setConsent(result.data);
    setConsentPrompt(false);
    if (session) await openSession(session.id, true);
  }

  async function startRun() {
    if (!session || !consent?.granted) return;
    if (runRetry.current?.sessionId !== session.id) runRetry.current = { sessionId: session.id, key: crypto.randomUUID() };
    const result = await commands.companyAssistanceStartRun(session.id, runRetry.current.key);
    if (result.status === "error") throw result.error;
    runRetry.current = null;
    await refreshSession(session.id);
    await inspectRun(session.id, result.data.id);
    await refreshHistory();
  }

  async function cancelRun() {
    if (!session || !run) return;
    const result = await commands.companyAssistanceCancelRun(session.id, run.id);
    if (result.status === "error") throw result.error;
    await refreshSession(session.id);
    await inspectRun(session.id, run.id);
    await refreshHistory();
  }

  async function retryRun() {
    if (!session || !run || !consent?.granted) return;
    const result = await commands.companyAssistanceRetryRun(session.id, run.id);
    if (result.status === "error") throw result.error;
    await refreshSession(session.id);
    await inspectRun(session.id, run.id);
    await refreshHistory();
  }

  function openHistoryEntry(id: string) {
    setDraftSuggestion("");
    void runOperation(async () => { await openSession(id, Boolean(consent?.granted)); });
  }

  const artifacts = session?.artifacts ?? [];

  return (
    <div className="space-y-4">
      {restoring && <p role="status">Restoring assistance history…</p>}
      {history.length > 0 && <section aria-label="Assistance history" className="space-y-2">
        <h2 className="font-semibold">History</h2>
        <ul className="space-y-1">
          {history.map((entry) => <li key={entry.id}>
            <Button variant="outline" aria-pressed={session?.id === entry.id} onClick={() => openHistoryEntry(entry.id)}>
              {entry.title} · {entry.runs?.[0]?.status ?? "no runs"} · {formatActivity(entry.last_activity)}
            </Button>
          </li>)}
        </ul>
        {nextHistoryOffset !== null && <Button variant="outline" disabled={busy} onClick={() => void runOperation(async () => {
          const page = await commands.companyAssistanceHistory(nextHistoryOffset);
          if (page.status === "error") throw page.error;
          setHistory((current) => [...current, ...page.data.filter((entry) => !current.some((seen) => seen.id === entry.id))]);
          setNextHistoryOffset(page.data.length === 20 ? nextHistoryOffset + 20 : null);
        })}>Load more history</Button>}
      </section>}
      {consent && !consent.granted && !consentPrompt && <section aria-label="Assistance consent paused" className="space-y-2 rounded-lg border p-4">
        <p>Assistance consent is not active. Saved history stays readable, but submissions, clarifications, and investigations are blocked until you renew consent. Company Memory remains available.</p>
        <Button disabled={busy} onClick={() => void runOperation(renewConsent)}>Renew consent</Button>
      </section>}
      {!session && <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void runOperation(submit); }}>
        {workItemTitle && <p>Attached Work Item · {workItemTitle}</p>}
        <label className="block">What are you working on?
          <Textarea value={text} maxLength={16000} onChange={(event) => setText(event.target.value)} placeholder="Describe your request or paste an email" />
        </label>
        <label className="flex gap-2"><input type="checkbox" checked={isEmail} onChange={(event) => setIsEmail(event.target.checked)} /> This is a customer email</label>
        <label className="block">Objective
          <select className="block rounded border p-2" value={purpose} onChange={(event) => setPurpose(event.target.value)}>
            <option value="reconstruct_context">Reconstruct context</option>
            <option value="prepare_customer_update">Prepare a customer update</option>
            <option value="prepare_internal_followup">Prepare an internal follow-up</option>
            <option value="identify_missing_information">Identify missing information</option>
          </select>
        </label>
        <Button type="button" variant="outline" onClick={() => setShowSource(!showSource)}>Attach source reference</Button>
        {showSource && <div className="space-y-2">
          {(["provider", "connection_id", "source_id"] as const).map((field) => <label key={field} className="block">{field.replaceAll("_", " ")}<Input required value={source[field]} onChange={(event) => setSource({ ...source, [field]: event.target.value })} /></label>)}
        </div>}
        <Button type="submit" disabled={busy || (!text.trim() && !workItemId && !showSource)}>Submit request</Button>
      </form>}
      {consentPrompt && consent && !consent.granted && <section role="dialog" aria-label="Assistance consent" className="space-y-3 rounded-lg border p-4">
        <h2 className="font-semibold">Enable private assistance</h2>
        <p>Your submitted objective, pasted content and attached references are transmitted to your organization’s Dystil Cloud and stored in a private Company Brain session. You can access your session subject to current organization and evidence permissions. Designated support access requires a separate grant. You can withdraw consent and delete one session or all assistance history in privacy settings.</p>
        <p>Model processing, desktop observation and development reuse require independent approval. Your consent applies to the current organization and processing terms ({consent.terms_version}).</p>
        <Button disabled={busy} onClick={() => void runOperation(async () => {
          const result = await commands.companyAssistanceGrant(consent.terms_version);
          if (result.status === "error") throw result.error;
          setConsent(result.data);
          setConsentPrompt(false);
        })}>Enable assistance</Button>
        <Button variant="ghost" disabled={busy} onClick={() => setConsentPrompt(false)}>Decline</Button>
      </section>}
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Working…</p>}
      {session && <section className="space-y-3">
        <div className="flex justify-between">
          <h2 className="font-semibold">Assistance session</h2>
          <Button variant="outline" onClick={() => { setSession(null); setBrief(null); setRun(null); setText(""); setPassage(null); setClarification(""); setCandidate(""); setRequestId(""); setDraftSuggestion(""); }}>New request</Button>
        </div>
        <p>Business result · {brief?.result_status ?? "unavailable"}</p>
        <section aria-label="Investigation" className="space-y-2 rounded border p-3">
          <h3 className="font-medium">Investigation</h3>
          <p>Execution state · {run ? `${run.status} · ${run.stage}${run.attempt > 0 ? ` · attempt ${run.attempt}` : ""}` : "No run reported"}</p>
          {run?.failure_code && <p>Failure · {run.failure_code}</p>}
          {run?.result_status && <p>Investigation business result · {run.result_status}</p>}
          {consent?.granted && <div className="flex gap-2">
            {!runActive && <Button variant="outline" disabled={busy} onClick={() => void runOperation(startRun)}>Start investigation</Button>}
            {runActive && <Button variant="outline" disabled={busy} onClick={() => void runOperation(cancelRun)}>Cancel investigation</Button>}
            {run?.status === "failed" && <Button variant="outline" disabled={busy} onClick={() => void runOperation(retryRun)}>Retry investigation</Button>}
          </div>}
        </section>
        {run?.findings && <section aria-label="Investigation findings" className="space-y-3 rounded border p-3">
          <h3 className="font-semibold">Investigation findings</h3>
          {run.findings.requests.map((request) => <article key={request.id} className="space-y-2">
            <h4 className="font-medium">{request.objective}</h4>
            {request.facts.map((fact, index) => <div key={index}>
              {fact.aspect} · {fact.state} · {fact.knowledge_state} · {fact.applicability}
              {fact.evidence_ids.map((id) => <Button key={id} variant="ghost" onClick={() => void runOperation(async () => {
                setPassage(null);
                const evidence = await commands.companyEvidenceGet(id);
                if (evidence.status === "error") throw evidence.error;
                setPassage(evidence.data);
              })}>View investigation evidence</Button>)}
            </div>)}
            {request.investigation_leads?.map((lead, index) => <blockquote className="border-l-2 pl-3" key={index}>
              {lead.text}<footer>Lead · {lead.provider} · {lead.source_id}</footer>
            </blockquote>)}
            {request.gaps.map((gap, index) => <p key={index}>{gap.suggested_action}</p>)}
            {request.followups.map((followup, index) => <p key={index}>Follow-up · {followup.recipient ?? "Recipient unconfirmed"} · {followup.question}</p>)}
          </article>)}
        </section>}
        <CompanyDraft
          sessionId={session.id}
          artifacts={artifacts}
          granted={Boolean(consent?.granted)}
          suggestionText={draftSuggestion}
          onChanged={async () => {
            await refreshSession(session.id);
            await refreshHistory();
          }}
        />
        {session.requests.map((request) => {
          const result = brief?.requests.find((entry) => entry.id === request.id);
          return <article className="space-y-2 rounded border p-3" key={request.id}>
            <h3 className="font-medium">{request.objective}</h3>
            <p>{result?.status ?? request.status}</p>
            {request.candidate_ids.filter((id) => candidateNames[id]).map((id) => <Button key={id} variant="outline" onClick={() => { setRequestId(request.id); setCandidate(id); }}>{candidateNames[id]}</Button>)}
            {result?.facts.map((fact, index) => <div key={index}>{fact.aspect} · {fact.state} · {fact.knowledge_state} · {fact.applicability}
              {fact.evidence_ids.map((id) => <Button key={id} variant="ghost" onClick={() => void runOperation(async () => {
                setPassage(null); const evidence = await commands.companyEvidenceGet(id);
                if (evidence.status === "error") throw evidence.error;
                setPassage(evidence.data);
              })}>View evidence</Button>)}
            </div>)}
            {result?.obligations.map((entry, index) => <p key={index}>{entry.action} · {entry.status} · {entry.owner ?? "Owner unconfirmed"}</p>)}
            {result?.gaps.map((gap, index) => <p key={index}>{gap.suggested_action}</p>)}
            {result?.followups.map((followup, index) => <p key={index}>Follow-up · {followup.recipient ?? "Recipient unconfirmed"} · {followup.question}</p>)}
          </article>;
        })}
        {passage && <blockquote className="whitespace-pre-wrap border-l-2 pl-3">{passage.text}</blockquote>}
        {consent?.granted && <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void runOperation(clarify); }}>
          <label className="block">Clarify request
            <select className="block rounded border p-2" value={requestId} onChange={(event) => { setRequestId(event.target.value); setCandidate(""); }}>
              <option value="">General clarification</option>
              {session.requests.map((request) => <option key={request.id} value={request.id}>{request.objective}</option>)}
            </select>
          </label>
          {candidate && <p>Selected Work Item · {candidateNames[candidate]}</p>}
          <Textarea aria-label="Clarification" value={clarification} onChange={(event) => setClarification(event.target.value)} />
          <Button disabled={busy || (!clarification.trim() && !candidate)}>Submit clarification</Button>
        </form>}
      </section>}
    </div>
  );
}
