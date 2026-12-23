"use client";

import Link from "next/link";
import { BookOpen, Eye, House, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { useCompanyBrainAvailable } from "@/components/auth/session-provider";
import { CompanyContext } from "./company-context";
import { Button, buttonVariants } from "@/components/ui/button";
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
    <section className="min-h-full bg-ground text-sm">
      <nav aria-label="Company Brain" className="flex flex-wrap items-center justify-between gap-3 border-b border-line-2b px-6 py-3">
        <div className="flex items-center gap-2 text-muted-ink"><House size={15} /> Company Brain <span>/</span> <h1 className="font-semibold text-ink">Context</h1></div>
        <div className="flex flex-wrap gap-2">
          <Link className={buttonVariants({ variant: "outline", size: "sm" })} href="/home/memory"><BookOpen size={15} /> Search Company Memory</Link>
          <Link className={buttonVariants({ variant: "outline", size: "sm" })} href="/onboarding"><Eye size={15} /> Set up observation</Link>
          <Link className={buttonVariants({ size: "sm" })} href={ask}><Sparkles size={15} /> Ask for a Fix</Link>
        </div>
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
    <section className="mx-auto max-w-5xl space-y-5 px-8 py-8 text-sm">
      <Link href="/home" className="inline-flex items-center gap-2 text-sm font-medium text-green-deep underline underline-offset-4"><House size={15} /> Back to Context</Link>
      <h1 className="text-[31px] font-semibold tracking-tight">Company Memory</h1>
      <form className="flex items-end gap-3 rounded-xl border border-line-2b bg-paper p-4" onSubmit={(event) => { event.preventDefault(); if (!busy) void search(); }}>
        <label className="flex-1 space-y-1">Search Work Items
          <Input maxLength={400} value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <Button disabled={busy} type="submit">{busy ? "Searching…" : "Search"}</Button>
      </form>
      {message && <p role="alert">{message}</p>}
      {matches?.length === 0 && <p role="status">No matching Work Items.</p>}
      {matches && matches.length > 0 && (
        <ul className="space-y-2 rounded-xl border border-line-2b bg-paper p-4" aria-label="Matching Work Items">
          {matches.map(({ item }) => (
            <li key={item.id}>
              <Button className="h-auto min-h-10 w-full justify-start whitespace-normal text-left" variant="outline" aria-pressed={selected === item.id} onClick={() => setSelected(item.id)}>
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
    <article className="space-y-4 rounded-xl border border-line-2b bg-paper p-5">
      <h2 className="text-xl font-medium">{item.description}</h2>
      <Button variant="outline" onClick={() => setAssist(!assist)}>Start assistance</Button>
      {assist && <CompanyContext workItemId={id} workItemTitle={item.description} />}
      {error && <p role="alert">{error}</p>}
      <h3 className="border-t border-line-2b pt-4 font-semibold">Current state</h3>
      <ul className="grid grid-cols-3 gap-2">{["development", "qa", "deployment"].map((aspect) => {
        const status = item.statuses[aspect];
        const summary = status?.status ?? status?.knowledge_state ?? (status?.active_claims.length ? "disputed" : "unconfirmed");
        return <li className="rounded-lg border border-line-2b bg-recessed p-3" key={aspect}><span className="block text-xs font-medium capitalize text-muted-ink">{aspect}</span><span className="block font-semibold capitalize">{summary}</span></li>;
      })}</ul>
      {item.state_claims.length > 0 && <>
        <h3 className="border-t border-line-2b pt-4 font-semibold">Reported states</h3>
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
        <h3 className="border-t border-line-2b pt-4 font-semibold">Responsibilities and dependencies</h3>
        <ul>{item.obligations.map((obligation, index) => (
          <li key={index}>{obligation.action} · {obligation.owner ?? "Owner unconfirmed"} · {obligation.status.replaceAll("_", " ")}</li>
        ))}</ul>
      </>}
      {timeline.length > 0 && <>
        <h3 className="border-t border-line-2b pt-4 font-semibold">Evidence timeline</h3>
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
        <h3 className="border-t border-line-2b pt-4 font-semibold">Related work</h3>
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
  return <blockquote className="whitespace-pre-wrap rounded-lg border border-line-2b bg-recessed p-4">{evidence.text}</blockquote>;
}
