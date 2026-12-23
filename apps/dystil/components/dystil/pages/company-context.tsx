"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, ChevronRight, History, Sparkles, X } from "lucide-react";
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
  const [activeSection, setActiveSection] = useState<"Context" | "Investigation" | "Draft">("Context");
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
    setActiveSection("Context");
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
  const evidenceRequests = [...(brief?.requests ?? []), ...(run?.findings?.requests ?? [])];
  const evidenceIds = Array.from(new Set(evidenceRequests.flatMap((request) => request.facts.flatMap((fact) => fact.evidence_ids))));
  const title = history.find((entry) => entry.id === session?.id)?.title ?? session?.requests[0]?.objective;

  async function openEvidence(id: string) {
    await runOperation(async () => {
      setPassage(null);
      const evidence = await commands.companyEvidenceGet(id);
      if (evidence.status === "error") throw evidence.error;
      setPassage(evidence.data);
    });
  }

  return (
    <div className={session && !workItemId ? "grid min-h-full grid-cols-[minmax(0,1fr)_275px] xl:grid-cols-[minmax(0,1fr)_315px]" : ""}>
      <div className="mx-auto w-full max-w-[820px] space-y-4 px-7 py-7 lg:px-11">
      {restoring && <p role="status">Restoring assistance history…</p>}
      {history.length > 0 && <section aria-label="Assistance history" className="space-y-3 rounded-xl border border-line-2b bg-paper p-4">
        <h2 className="flex items-center gap-2 font-semibold"><History size={15} /> History</h2>
        <ul className="space-y-1">
          {history.map((entry) => <li key={entry.id}>
            <Button className="h-auto min-h-10 w-full justify-start whitespace-normal text-left" variant="outline" aria-pressed={session?.id === entry.id} onClick={() => openHistoryEntry(entry.id)}>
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
      {consent && !consent.granted && !consentPrompt && <section aria-label="Assistance consent paused" className="space-y-2 rounded-xl border border-line-2b bg-paper p-4">
        <p>Assistance consent is not active. Saved history stays readable, but submissions, clarifications, and investigations are blocked until you renew consent. Company Memory remains available.</p>
        <Button disabled={busy} onClick={() => void runOperation(renewConsent)}>Renew consent</Button>
      </section>}
      {!session && <div className="pb-3 pt-10 text-center">
        <span className="mx-auto mb-5 grid h-14 w-14 place-items-center rounded-xl border border-line-2b bg-paper text-green-deep"><Sparkles size={23} /></span>
        <h1 className="text-[31px] font-semibold leading-tight tracking-[-0.04em]">What are you working on?</h1>
        <p className="mt-3 text-muted-ink">Reconstruct the context, investigate missing information, or prepare a customer update.</p>
      </div>}
      {!session && <form className="space-y-4 rounded-xl border border-line-2b bg-paper p-5" onSubmit={(event) => { event.preventDefault(); void runOperation(submit); }}>
        {workItemTitle && <p>Attached Work Item · {workItemTitle}</p>}
        <label className="block font-medium">What are you working on?
          <Textarea className="mt-2 min-h-[124px] bg-recessed" value={text} maxLength={16000} onChange={(event) => setText(event.target.value)} placeholder="Describe your request or paste an email" />
        </label>
        <label className="flex gap-2"><input type="checkbox" checked={isEmail} onChange={(event) => setIsEmail(event.target.checked)} /> This is a customer email</label>
        <label className="block">Objective
          <select className="mt-1 block w-full rounded-lg border border-line-2c bg-paper p-2" value={purpose} onChange={(event) => setPurpose(event.target.value)}>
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
      {consentPrompt && consent && !consent.granted && <section role="dialog" aria-label="Assistance consent" className="space-y-3 rounded-xl border border-line-2b bg-paper p-4">
        <h2 className="font-semibold">Enable private assistance</h2>
        <p>Your submitted objective, pasted content and attached references are transmitted to your organization’s Dystil Cloud and stored in a private Company Brain session. You can access your session subject to current organization and evidence permissions. Designated support access requires a separate grant. You can withdraw consent and delete one session or all assistance history in privacy settings.</p>
        <p>Model processing, desktop observation and development reuse require independent approval. Your consent applies to the current organization and processing terms ({consent.terms_version}).</p>
        <Button disabled={busy} onClick={() => void runOperation(async () => {
          const result = await commands.companyAssistanceGrant(consent.terms_version);
          if (result.status === "error") throw result.error;
          setConsent(result.data);
          setConsentPrompt(false);
        })}>Enable assistance</Button>
        <Button variant="outline" disabled={busy} onClick={() => setConsentPrompt(false)}>Decline</Button>
      </section>}
      {error && <p role="alert" className="rounded-lg border border-destructive/25 bg-destructive-muted p-3 text-destructive">{error}</p>}
      {busy && <p role="status">Working…</p>}
      {session && <section className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="text-xs font-medium text-muted-ink">Assistance session</h2><h1 className="mt-1 text-[31px] font-semibold leading-tight tracking-[-0.04em]">{title ?? "Company context"}</h1></div>
          <Button variant="outline" onClick={() => { setSession(null); setActiveSection("Context"); setBrief(null); setRun(null); setText(""); setPassage(null); setClarification(""); setCandidate(""); setRequestId(""); setDraftSuggestion(""); }}>New request</Button>
        </div>
        <div className="flex flex-wrap gap-2"><p className="rounded-full border border-line-2c bg-paper px-3 py-1 text-xs font-medium text-ink-3">Business result · {brief?.result_status ?? "unavailable"}</p><span className="rounded-full border border-line-2b bg-paper px-3 py-1 text-xs text-muted-ink">Private session</span></div>
        <nav aria-label="Session sections" className="flex flex-wrap gap-5 border-b border-line-2b text-sm font-semibold text-ink-3">
          {(["Context", "Investigation", "Draft"] as const).map((section) => <button
            key={section}
            type="button"
            aria-pressed={activeSection === section}
            onClick={() => setActiveSection(section)}
            className={`border-b-2 px-1 py-3 focus-visible:ring-2 focus-visible:ring-green-mark ${activeSection === section ? "border-green-deep text-ink" : "border-transparent hover:text-green-deep"}`}
          >{section}</button>)}
        </nav>
        <div hidden={activeSection !== "Context"} className="space-y-3"><h2 className="text-lg font-semibold">Context report</h2>
        {session.requests.map((request) => {
          const result = brief?.requests.find((entry) => entry.id === request.id);
          return <article className="space-y-2 rounded-xl border border-line-2b bg-paper p-4" key={request.id}>
            <h3 className="text-lg font-semibold">{request.objective}</h3>
            <p className="inline-flex rounded-md bg-recessed px-2 py-1 text-xs font-medium text-ink-3">{result?.status ?? request.status}</p>
            {request.candidate_ids.filter((id) => candidateNames[id]).map((id) => <Button key={id} variant="outline" onClick={() => { setRequestId(request.id); setCandidate(id); }}>{candidateNames[id]}</Button>)}
            {result?.facts.map((fact, index) => <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line-2b bg-recessed p-3" key={index}>{fact.aspect} · {fact.state} · {fact.knowledge_state} · {fact.applicability}
              {fact.evidence_ids.map((id) => <Button key={id} variant="outline" onClick={() => void openEvidence(id)}>View evidence</Button>)}
            </div>)}
            {result?.obligations.map((entry, index) => <p key={index}>{entry.action} · {entry.status} · {entry.owner ?? "Owner unconfirmed"}</p>)}
            {result?.gaps.map((gap, index) => <p key={index}>{gap.suggested_action}</p>)}
            {result?.followups.map((followup, index) => <p key={index}>Follow-up · {followup.recipient ?? "Recipient unconfirmed"} · {followup.question}</p>)}
          </article>;
        })}
          <section className="rounded-xl border border-line-2b bg-paper p-4">
            <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold">Next step</h3><Button variant="outline" onClick={() => setActiveSection("Investigation")}>Open investigation</Button></div>
            <p className="mt-2 text-sm text-muted-ink">Review investigation findings and identify missing information.</p>
          </section>
        </div>
        <div hidden={activeSection !== "Investigation"} className="space-y-3">
        <section aria-label="Investigation" className="space-y-2 rounded-xl border border-line-2b bg-paper p-4">
          <h3 className="font-medium">Investigation</h3>
          <p>Execution state · {run ? `${run.status} · ${run.stage}${run.attempt > 0 ? ` · attempt ${run.attempt}` : ""}` : "No run reported"}</p>
          {run?.failure_code && <p>Failure · {run.failure_code}</p>}
          {run?.result_status && <p>Investigation business result · {run.result_status}</p>}
          {consent?.granted && <div className="flex flex-wrap gap-2">
            {!runActive && <Button variant="outline" disabled={busy} onClick={() => void runOperation(startRun)}>Start investigation</Button>}
            {runActive && <Button variant="outline" disabled={busy} onClick={() => void runOperation(cancelRun)}>Cancel investigation</Button>}
            {run?.status === "failed" && <Button variant="outline" disabled={busy} onClick={() => void runOperation(retryRun)}>Retry investigation</Button>}
          </div>}
        </section>
        {run?.findings && <section aria-label="Investigation findings" className="space-y-3 rounded-xl border border-line-2b bg-paper p-4">
          <h3 className="font-semibold">Investigation findings</h3>
          {run.findings.requests.map((request) => <article key={request.id} className="space-y-2">
            <h4 className="font-medium">{request.objective}</h4>
            {request.facts.map((fact, index) => <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line-2b bg-recessed p-3" key={index}>
              {fact.aspect} · {fact.state} · {fact.knowledge_state} · {fact.applicability}
              {fact.evidence_ids.map((id) => <Button key={id} variant="outline" onClick={() => void openEvidence(id)}>View investigation evidence</Button>)}
            </div>)}
            {request.investigation_leads?.map((lead, index) => <blockquote className="border-l-2 pl-3" key={index}>
              {lead.text}<footer>Lead · {lead.provider} · {lead.source_id}</footer>
            </blockquote>)}
            {request.gaps.map((gap, index) => <p key={index}>{gap.suggested_action}</p>)}
            {request.followups.map((followup, index) => <p key={index}>Follow-up · {followup.recipient ?? "Recipient unconfirmed"} · {followup.question}</p>)}
          </article>)}
        </section>}
        </div>
        <div hidden={activeSection !== "Draft"}>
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
        </div>
        {consent?.granted && <form className="space-y-3 rounded-xl border border-line-2b bg-paper p-4" onSubmit={(event) => { event.preventDefault(); void runOperation(clarify); }}>
          <label className="block">Clarify request
            <select className="mt-1 block w-full rounded-lg border border-line-2c bg-paper p-2" value={requestId} onChange={(event) => { setRequestId(event.target.value); setCandidate(""); }}>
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
      {session && <aside aria-label="Sources" className="sticky top-0 min-w-0 self-start overflow-y-auto border-l border-line-2b bg-paper px-4 py-6 max-h-[calc(100dvh-180px)]">
        <div className="flex items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-lg font-semibold"><BookOpen size={17} /> Sources <span className="rounded-md bg-ground px-2 py-1 text-xs">{evidenceIds.length}</span></h2>{passage && <Button size="icon" variant="ghost" aria-label="Close passage" onClick={() => setPassage(null)}><X size={15} /></Button>}</div>
        {passage ? <div className="mt-4 rounded-xl border border-line-2b p-4">
          <p className="text-xs text-muted-ink">{passage.provider} {passage.effective_at && formatActivity(passage.effective_at)}</p>
          <blockquote className="mt-3 whitespace-pre-wrap break-words border-l-2 border-green-mark pl-3 leading-relaxed">{passage.text}</blockquote>
        </div> : <div className="mt-4 space-y-2">
          <p className="text-xs text-muted-ink">Evidence supporting this session.</p>
          {evidenceIds.map((id, index) => <button type="button" key={id} onClick={() => void openEvidence(id)} className="flex w-full items-center gap-2 rounded-lg border border-line-2b bg-paper p-3 text-left hover:bg-recessed focus-visible:ring-2 focus-visible:ring-green-mark"><span className="rounded-md bg-ground px-2 py-1 text-xs font-semibold">{index + 1}</span><span className="min-w-0 flex-1 font-medium">View passage {index + 1}</span><ChevronRight size={14} /></button>)}
          {!evidenceIds.length && <p className="rounded-lg border border-line-2b bg-recessed p-3 text-xs text-muted-ink">No evidence available yet.</p>}
        </div>}
      </aside>}
    </div>
  );
}
