"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  commands, type AssistanceConsent, type AssistanceSessionView,
  type AssistanceBriefView, type CompanyEvidence,
} from "@/lib/utils/tauri";

export function CompanyContext({ workItemId, workItemTitle }: { workItemId?: string; workItemTitle?: string } = {}) {
  const [text, setText] = useState("");
  const [purpose, setPurpose] = useState("reconstruct_context");
  const [source, setSource] = useState({ provider: "", connection_id: "", source_id: "" });
  const [showSource, setShowSource] = useState(false);
  const [isEmail, setIsEmail] = useState(false);
  const [consent, setConsent] = useState<AssistanceConsent | null>(null);
  const [session, setSession] = useState<AssistanceSessionView | null>(null);
  const [brief, setBrief] = useState<AssistanceBriefView | null>(null);
  const [clarification, setClarification] = useState("");
  const [requestId, setRequestId] = useState("");
  const [candidate, setCandidate] = useState("");
  const [candidateNames, setCandidateNames] = useState<Record<string, string>>({});
  const [passage, setPassage] = useState<CompanyEvidence | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const retry = useRef<{ input: string; key: string } | null>(null);
  const lock = useRef(false);

  async function run(operation: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try { await operation(); } catch (cause) {
      setError(typeof cause === "string" ? cause : "Assistance is temporarily unavailable.");
    } finally { lock.current = false; setBusy(false); }
  }

  async function inspect(id: string) {
    const result = await commands.companyAssistanceGet(id);
    if (result.status === "error") throw result.error;
    setSession(result.data);
    const names: Record<string, string> = {};
    for (const request of result.data.requests) {
      for (const id of request.candidate_ids) {
        const item = await commands.companyWorkGet(id);
        if (item.status === "ok") names[id] = item.data.description;
      }
    }
    setCandidateNames(names);
    const output = await commands.companyAssistanceBrief(id);
    if (output.status === "error") throw output.error;
    setBrief(output.data);
  }

  async function submit() {
    const current = await commands.companyAssistanceConsent();
    if (current.status === "error") throw current.error;
    setConsent(current.data);
    if (!current.data.granted) return;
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
    await inspect(created.data.id);
    retry.current = null;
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
    await inspect(session.id);
  }

  return (
    <div className="space-y-4">
      {!session && <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void run(submit); }}>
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
      {consent && !consent.granted && <section role="dialog" aria-label="Assistance consent" className="space-y-3 rounded-lg border p-4">
        <h2 className="font-semibold">Enable private assistance</h2>
        <p>Your submitted objective, pasted content and attached references are transmitted to your organization’s Dystil Cloud and stored in a private Company Brain session. You can access your session subject to current organization and evidence permissions. Designated support access requires a separate grant. You can delete sessions and withdraw consent in privacy settings when those controls are available during the pilot.</p>
        <p>Model processing, desktop observation and development reuse require independent approval. Your consent applies to the current organization and processing terms ({consent.terms_version}).</p>
        <Button disabled={busy} onClick={() => void run(async () => {
          const result = await commands.companyAssistanceGrant(consent.terms_version);
          if (result.status === "error") throw result.error;
          setConsent(result.data);
        })}>Enable assistance</Button>
        <Button variant="ghost" disabled={busy} onClick={() => setConsent(null)}>Decline</Button>
      </section>}
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Working…</p>}
      {session && <section className="space-y-3">
        <div className="flex justify-between">
          <h2 className="font-semibold">Assistance session</h2>
          <Button variant="outline" onClick={() => { setSession(null); setBrief(null); setText(""); setPassage(null); }}>New request</Button>
        </div>
        {brief && <p>Result · {brief.result_status}</p>}
        {session.requests.map((request) => {
          const result = brief?.requests.find((entry) => entry.id === request.id);
          return <article className="space-y-2 rounded border p-3" key={request.id}>
            <h3 className="font-medium">{request.objective}</h3>
            <p>{result?.status ?? request.status}</p>
            {request.candidate_ids.filter((id) => candidateNames[id]).map((id) => <Button key={id} variant="outline" onClick={() => { setRequestId(request.id); setCandidate(id); }}>{candidateNames[id]}</Button>)}
            {result?.facts.map((fact, index) => <div key={index}>{fact.aspect} · {fact.state} · {fact.knowledge_state} · {fact.applicability}
              {fact.evidence_ids.map((id) => <Button key={id} variant="ghost" onClick={() => void run(async () => {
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
        <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void run(clarify); }}>
          <label className="block">Clarify request
            <select className="block rounded border p-2" value={requestId} onChange={(event) => { setRequestId(event.target.value); setCandidate(""); }}>
              <option value="">General clarification</option>
              {session.requests.map((request) => <option key={request.id} value={request.id}>{request.objective}</option>)}
            </select>
          </label>
          {candidate && <p>Selected Work Item · {candidateNames[candidate]}</p>}
          <Textarea aria-label="Clarification" value={clarification} onChange={(event) => setClarification(event.target.value)} />
          <Button disabled={busy || (!clarification.trim() && !candidate)}>Submit clarification</Button>
        </form>
      </section>}
    </div>
  );
}
