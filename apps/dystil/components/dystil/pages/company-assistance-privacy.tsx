"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { PrivacyCard } from "../page-primitives";
import { commands, type AssistanceConsent, type AssistanceHistoryEntry } from "@/lib/utils/tauri";

export function CompanyAssistancePrivacy() {
  const [consent, setConsent] = useState<AssistanceConsent | null>(null);
  const [history, setHistory] = useState<AssistanceHistoryEntry[] | null>(null);
  const [nextHistoryOffset, setNextHistoryOffset] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const lock = useRef(false);

  const load = useCallback(async () => {
    const [consentResult, historyResult] = await Promise.all([
      commands.companyAssistanceConsent(),
      commands.companyAssistanceHistory(null),
    ]);
    if (consentResult.status === "error") throw consentResult.error;
    if (historyResult.status === "error") throw historyResult.error;
    setConsent(consentResult.data);
    setHistory(historyResult.data);
    setNextHistoryOffset(historyResult.data.length === 20 ? 20 : null);
  }, []);

  useEffect(() => {
    let active = true;
    void load().catch((cause) => {
      if (active) setError(typeof cause === "string" ? cause : "Assistance settings are temporarily unavailable.");
    });
    return () => { active = false; };
  }, [load]);

  async function run(operation: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try { await operation(); } catch (cause) {
      setError(typeof cause === "string" ? cause : "Assistance settings are temporarily unavailable.");
    } finally { lock.current = false; setBusy(false); }
  }

  async function withdraw() {
    const result = await commands.companyAssistanceWithdrawConsent();
    if (result.status === "error") throw result.error;
    setConsent(result.data);
    await load();
    setNotice("Assistance consent withdrawn. Queued and running investigations were cancelled.");
  }

  async function renew() {
    if (!consent) return;
    const result = await commands.companyAssistanceGrant(consent.terms_version);
    if (result.status === "error") throw result.error;
    setConsent(result.data);
    await load();
    setNotice("Assistance consent renewed.");
  }

  async function loadMoreHistory() {
    if (nextHistoryOffset === null) return;
    await run(async () => {
      const result = await commands.companyAssistanceHistory(nextHistoryOffset);
      if (result.status === "error") throw result.error;
      setHistory((current) => [
        ...(current ?? []),
        ...result.data.filter((entry) => !(current ?? []).some((seen) => seen.id === entry.id)),
      ]);
      setNextHistoryOffset(result.data.length === 20 ? nextHistoryOffset + 20 : null);
    });
  }

  async function deleteOne(entry: AssistanceHistoryEntry) {
    const result = await commands.companyAssistanceDelete(entry.id);
    if (result.status === "error") throw result.error;
    await load();
    setNotice(`Deleted ${entry.title} session.`);
  }

  async function deleteAll() {
    const result = await commands.companyAssistanceDeleteAll();
    if (result.status === "error") throw result.error;
    setConfirmDeleteAll(false);
    await load();
    setNotice(`Deleted ${result.data.deleted} assistance sessions.`);
  }

  return (
    <PrivacyCard title="Private assistance and history">
      Assistance sessions are stored in your organization’s Dystil Cloud. Withdrawing consent stops new submissions and investigation and cancels queued or running jobs. Deleting one session or all history is separate. Company Memory stays available.
      {error && <p role="alert" className="mt-[12px] rounded-[8px] bg-[#fff0ec] px-3 py-2.5 text-[14px] text-[#7d3028]">{error}</p>}
      {notice && <p role="status" className="mt-[12px] rounded-[8px] bg-[#f1f8f5] px-3 py-2.5 text-[14px] text-[#0f6e56]">{notice}</p>}
      {consent && <div className="mt-[14px] space-y-2">
        <p>Consent status · {consent.granted ? `active (${consent.terms_version})` : "withdrawn"}.</p>
        {consent.granted
          ? <Button variant="outline" disabled={busy} onClick={() => void run(withdraw)}>Withdraw assistance consent</Button>
          : <Button variant="outline" disabled={busy} onClick={() => void run(renew)}>Renew assistance consent</Button>}
      </div>}
      <div className="mt-[16px] space-y-2">
        <h3 className="font-medium text-[#1a1c20]">Assistance history</h3>
        {history === null
          ? <p>Loading assistance history…</p>
          : history.length === 0
            ? <p>No assistance sessions stored.</p>
            : <ul className="space-y-2">
              {history.map((entry) => <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#e1e1dc] p-2">
                <span>{entry.title} · {new Date(entry.last_activity).toLocaleString()}{entry.runs?.[0] ? ` · ${entry.runs[0].status}` : ""}</span>
                <Button variant="outline" size="sm" disabled={busy} aria-label={`Delete ${entry.title} session`} onClick={() => void run(() => deleteOne(entry))}>Delete session</Button>
              </li>)}
            </ul>}
        {nextHistoryOffset !== null && <Button variant="outline" disabled={busy} onClick={() => void loadMoreHistory()}>Load more history</Button>}
        {history && history.length > 0 && (confirmDeleteAll
          ? <div className="flex flex-wrap gap-2">
            <Button variant="destructive" disabled={busy} onClick={() => void run(deleteAll)}>Confirm delete all history</Button>
            <Button variant="ghost" disabled={busy} onClick={() => setConfirmDeleteAll(false)}>Cancel</Button>
          </div>
          : <Button variant="outline" disabled={busy} onClick={() => setConfirmDeleteAll(true)}>Delete all assistance history</Button>)}
      </div>
    </PrivacyCard>
  );
}
