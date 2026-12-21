"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useCompanyBrainAvailable } from "@/components/auth/session-provider";
import { CompanyContext } from "./company-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  type CompanyEvidence,
  type CompanyRelatedWork,
  type CompanyWorkDetails,
  type CompanyWorkMatch,
  commands,
} from "@/lib/utils/tauri";

export function EnterpriseHome({ children, initialText }: { children: React.ReactNode; initialText: string }) {
  const available = useCompanyBrainAvailable();
  if (!available) return children;
  const ask = initialText ? `/home/chat?initial=${encodeURIComponent(initialText)}` : "/home/chat";
  return (
    <section className="mx-auto max-w-4xl space-y-4 px-10 py-8">
      <h1 className="text-2xl font-semibold">Context</h1>
      <nav aria-label="Company Brain" className="flex gap-4">
        <Link className="underline" href="/home/memory">Search Company Memory</Link>
        <Link className="underline" href={ask}>Ask for a Fix</Link>
        <Link className="underline" href="/onboarding">Set up observation</Link>
      </nav>
      <CompanyContext />
    </section>
  );
}

export function CompanyMemory() {
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<CompanyWorkMatch[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function search() {
    setBusy(true);
    setMessage("");
    setSelected(null);
    setMatches(null);
    try {
      const result = await commands.companyWorkSearch(query.trim());
      if (result.status === "ok") setMatches(result.data);
      else setMessage(result.error);
    } catch {
      setMessage("Could not search Company Memory. Retry shortly.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto max-w-4xl space-y-5 px-10 py-8">
      <h1 className="text-2xl font-semibold">Company Memory</h1>
      <form className="flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); if (!busy) void search(); }}>
        <label className="flex-1 space-y-1">Search Work Items
          <Input maxLength={400} value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <Button disabled={busy} type="submit">{busy ? "Searching…" : "Search"}</Button>
      </form>
      {message && <p role="alert">{message}</p>}
      {matches?.length === 0 && <p role="status">No matching Work Items.</p>}
      {matches && matches.length > 0 && (
        <ul className="space-y-2" aria-label="Matching Work Items">
          {matches.map(({ item }) => (
            <li key={item.id}>
              <Button variant="outline" aria-pressed={selected === item.id} onClick={() => setSelected(item.id)}>
                {item.description}{item.refresh_pending ? " (refresh pending)" : ""}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {selected && <WorkItem key={selected} id={selected} onSelect={setSelected} />}
    </section>
  );
}

function WorkItem({ id, onSelect }: { id: string; onSelect: (id: string) => void }) {
  const [item, setItem] = useState<CompanyWorkDetails | null>(null);
  const [timeline, setTimeline] = useState<CompanyEvidence[]>([]);
  const [related, setRelated] = useState<CompanyRelatedWork[]>([]);
  const [assist, setAssist] = useState(false);
  const [citation, setCitation] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void Promise.all([commands.companyWorkGet(id), commands.companyWorkTimeline(id), commands.companyWorkRelated(id)])
      .then(([details, events, links]) => {
        if (!active) return;
        if (details.status === "error") { setError(details.error); return; }
        setItem(details.data);
        if (events.status === "ok") setTimeline(events.data);
        if (links.status === "ok") setRelated(links.data);
        if (events.status === "error" || links.status === "error") setError("Some Work Item context is unavailable.");
      }).catch(() => { if (active) setError("Could not load this Work Item."); });
    return () => { active = false; };
  }, [id]);

  if (!item) return error ? <p role="alert">{error}</p> : <p role="status">Opening Work Item…</p>;
  return (
    <article className="space-y-3 rounded-lg border border-line-2b p-4">
      <h2 className="text-xl font-medium">{item.description}</h2>
      <Button variant="outline" onClick={() => setAssist(!assist)}>Start assistance</Button>
      {assist && <CompanyContext workItemId={id} workItemTitle={item.description} />}
      {error && <p role="alert">{error}</p>}
      <h3 className="font-medium">Current state</h3>
      <ul>{["development", "qa", "deployment"].map((aspect) => {
        const status = item.statuses[aspect];
        const summary = status?.status ?? status?.knowledge_state ?? (status?.active_claims.length ? "disputed" : "unconfirmed");
        return <li key={aspect}><span className="capitalize">{aspect}</span> · <span className="capitalize">{summary}</span></li>;
      })}</ul>
      {item.state_claims.length > 0 && <>
        <h3 className="font-medium">Reported states</h3>
        <ul className="space-y-1">{item.state_claims.map((claim, index) => {
          const status = item.statuses[claim.aspect];
          const qualifier = claim.applicable === false ? "Different scope"
            : status?.superseded_by[claim.id] ? "Superseded"
            : claim.authority_verified ? "Verified source" : "Unverified report";
          return <li key={`${claim.id}:${index}`}>
            <span className="capitalize">{claim.aspect} · {claim.state}</span> · {qualifier}
            {claim.evidence_ids.map((evidenceId) => (
              <Button key={evidenceId} variant="ghost" onClick={() => setCitation(evidenceId)}>View passage</Button>
            ))}
          </li>;
        })}</ul>
      </>}
      {item.uncertainty.responsibility_unconfirmed && <p>Responsibility requires confirmation.</p>}
      {item.obligations.length > 0 && <>
        <h3 className="font-medium">Responsibilities and dependencies</h3>
        <ul>{item.obligations.map((obligation, index) => (
          <li key={index}>{obligation.action} · {obligation.owner ?? "Owner unconfirmed"} · {obligation.status.replaceAll("_", " ")}</li>
        ))}</ul>
      </>}
      {timeline.length > 0 && <>
        <h3 className="font-medium">Evidence timeline</h3>
        <ol>{timeline.map((event, index) => (
          <li key={event.id}>
            <Button variant="ghost" aria-pressed={citation === event.id} onClick={() => setCitation(event.id)}>
              {event.effective_at ?? "Undated"} · {event.provider} · Passage {index + 1}
            </Button>
          </li>
        ))}</ol>
      </>}
      {citation && <Evidence key={citation} id={citation} />}
      {related.length > 0 && <>
        <h3 className="font-medium">Related work</h3>
        {related.map((link) => (
          <Button key={`${link.source}:${link.target}:${link.relationship}`} variant="outline" onClick={() => onSelect(link.source === id ? link.target : link.source)}>
            Open {link.relationship.replaceAll("_", " ")} Work Item
          </Button>
        ))}
      </>}
    </article>
  );
}

function Evidence({ id }: { id: string }) {
  const [evidence, setEvidence] = useState<CompanyEvidence | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void commands.companyEvidenceGet(id).then((result) => {
      if (!active) return;
      if (result.status === "ok") setEvidence(result.data);
      else setError(result.error);
    }).catch(() => { if (active) setError("Could not load this passage."); });
    return () => { active = false; };
  }, [id]);
  if (error) return <p role="alert">{error}</p>;
  if (!evidence) return <p role="status">Opening passage…</p>;
  return <blockquote className="whitespace-pre-wrap border-l-2 border-line-2b pl-3">{evidence.text}</blockquote>;
}
