import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CompanyContext } from "./company-context";

const commands = vi.hoisted(() => ({
  companyAssistanceConsent: vi.fn(),
  companyAssistanceGrant: vi.fn(),
  companyAssistanceWithdrawConsent: vi.fn(),
  companyAssistanceCreate: vi.fn(),
  companyAssistanceGet: vi.fn(),
  companyAssistanceBrief: vi.fn(),
  companyAssistanceClarify: vi.fn(),
  companyAssistanceHistory: vi.fn(),
  companyAssistanceDelete: vi.fn(),
  companyAssistanceDeleteAll: vi.fn(),
  companyAssistanceStartRun: vi.fn(),
  companyAssistanceGetRun: vi.fn(),
  companyAssistanceCancelRun: vi.fn(),
  companyAssistanceRetryRun: vi.fn(),
  companyAssistanceContacts: vi.fn(),
  companyAssistanceContactSuggestions: vi.fn(),
  companyAssistancePrepareArtifacts: vi.fn(),
  companyAssistanceGetArtifact: vi.fn(),
  companyAssistanceRefreshArtifact: vi.fn(),
  companyAssistanceEditArtifact: vi.fn(),
  companyAssistanceFeedback: vi.fn(),
  companyAssistanceSubmitFeedback: vi.fn(),
  companyWorkGet: vi.fn(),
  companyEvidenceGet: vi.fn(),
}));
vi.mock("@/lib/utils/tauri", () => ({ commands }));

const now = "2026-12-21T10:00:00Z";
const sessionRun = { id: "run", status: "complete", stage: "complete", attempt: 1, failure_code: null, created_at: now, updated_at: now };
const sessionArtifact = { id: "artifact", revision: 1, kind: "customer_draft", validation_status: "needs_review", created_at: now };
const historyEntry = {
  id: "session", title: "Reconstruct context", objective: "reconstruct_context", request_count: 1,
  created_at: now, last_activity: now, runs: [sessionRun], artifacts: [sessionArtifact],
};
const runView = { id: "run", session_id: "session", status: "complete", stage: "complete", attempt: 1, failure_code: null, result_status: "partial", findings: null };

describe("Private Company Brain assistance", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    commands.companyAssistanceConsent.mockResolvedValue({ status: "ok", data: { terms_version: "v1", granted: false } });
    commands.companyAssistanceHistory.mockResolvedValue({ status: "ok", data: [] });
    commands.companyAssistanceContactSuggestions.mockResolvedValue({ status: "ok", data: [] });
    commands.companyAssistanceGetArtifact.mockResolvedValue({ status: "error", error: "This Company Memory resource is unavailable." });
    commands.companyAssistanceFeedback.mockResolvedValue({ status: "ok", data: [] });
  });

  it("keeps pasted input local until explicit opt-in and deliberate submission", async () => {
    commands.companyAssistanceConsent
      .mockResolvedValueOnce({ status: "ok", data: { terms_version: "v1", granted: false } })
      .mockResolvedValueOnce({ status: "ok", data: { terms_version: "v1", granted: false } })
      .mockResolvedValueOnce({ status: "ok", data: { terms_version: "v1", granted: true } });
    commands.companyAssistanceGrant.mockResolvedValue({ status: "ok", data: { terms_version: "v1", granted: true } });
    commands.companyAssistanceCreate.mockResolvedValue({ status: "ok", data: { id: "session" } });
    commands.companyAssistanceGet.mockResolvedValue({ status: "ok", data: { id: "session", requests: [{ id: "r", objective: "QA?", status: "missing_evidence", candidate_ids: [], selected_work_item_id: null }] } });
    commands.companyAssistanceBrief.mockResolvedValue({ status: "ok", data: { result_status: "partial", requests: [{ id: "r", status: "missing_evidence", objective: "QA?", facts: [], obligations: [], gaps: [{ field: "qa", suggested_action: "Confirm QA." }], followups: [] }] } });
    render(<CompanyContext />);
    await waitFor(() => expect(commands.companyAssistanceConsent).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText("What are you working on?"), { target: { value: "QA?" } });
    expect(commands.companyAssistanceCreate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
    await screen.findByRole("dialog", { name: "Assistance consent" });
    expect(commands.companyAssistanceCreate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Enable assistance" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(commands.companyAssistanceCreate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
    expect(await screen.findByText("Confirm QA.")).toBeTruthy();
    expect(commands.companyAssistanceCreate).toHaveBeenCalledWith({ objective: "reconstruct_context", request: "QA?" }, expect.any(String));
  });

  it("suggests contacts from the submitted customer email without selecting one", async () => {
    commands.companyAssistanceConsent.mockResolvedValue({ status: "ok", data: { terms_version: "v1", granted: true } });
    commands.companyAssistanceCreate.mockResolvedValue({ status: "ok", data: { id: "session" } });
    commands.companyAssistanceGet.mockResolvedValue({ status: "ok", data: { id: "session", requests: [], runs: [], artifacts: [] } });
    commands.companyAssistanceBrief.mockResolvedValue({ status: "ok", data: { result_status: "partial", requests: [] } });
    commands.companyAssistanceContactSuggestions.mockResolvedValue({
      status: "ok",
      data: [{ id: "contact", customer_id: "customer-acme", name: "Acme Contact", email: "contact@acme.test" }],
    });
    render(<CompanyContext />);
    await waitFor(() => expect(commands.companyAssistanceConsent).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText("What are you working on?"), {
      target: { value: "From: contact@acme.test\nWill it ship?" },
    });
    fireEvent.click(screen.getByLabelText("This is a customer email"));
    fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
    expect(await screen.findByText("Suggested from submitted email")).toBeTruthy();
    expect(commands.companyAssistanceContactSuggestions).toHaveBeenCalledWith(
      "From: contact@acme.test\nWill it ship?",
    );
    expect(screen.queryByText("Confirmed recipients")).toBeNull();
  });

  it("keeps the draft and blocks submission when consent is declined", async () => {
    render(<CompanyContext />);
    await waitFor(() => expect(commands.companyAssistanceConsent).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText("What are you working on?"), { target: { value: "QA?" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
    await screen.findByRole("dialog", { name: "Assistance consent" });
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByLabelText("What are you working on?")).toHaveValue("QA?");
    expect(commands.companyAssistanceGrant).not.toHaveBeenCalled();
    expect(commands.companyAssistanceCreate).not.toHaveBeenCalled();
  });

  it("restores history and separates execution state, business result, and artifact eligibility", async () => {
    commands.companyAssistanceConsent.mockResolvedValue({ status: "ok", data: { terms_version: "v1", granted: true } });
    commands.companyAssistanceHistory.mockResolvedValue({ status: "ok", data: [historyEntry] });
    commands.companyAssistanceGet.mockResolvedValue({ status: "ok", data: { id: "session", requests: [], runs: [sessionRun], artifacts: [sessionArtifact] } });
    commands.companyAssistanceBrief.mockResolvedValue({ status: "ok", data: { result_status: "partial", requests: [] } });
    commands.companyAssistanceGetRun.mockResolvedValue({ status: "ok", data: runView });
    render(<CompanyContext />);
    expect(await screen.findByText(/Business result · partial/)).toBeTruthy();
    expect(screen.getByText(/Execution state · complete · complete · attempt 1/)).toBeTruthy();
    expect(screen.getByText(/customer draft · revision 1 · needs review/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Reconstruct context/ })).toBeTruthy();
    expect(commands.companyAssistanceGet).toHaveBeenCalledWith("session");
    expect(commands.companyAssistanceGetRun).toHaveBeenCalledWith("session", "run");
  });

  it("keeps withdrawn history read-only and restores assistance after renewed consent", async () => {
    commands.companyAssistanceHistory.mockResolvedValue({ status: "ok", data: [historyEntry] });
    commands.companyAssistanceGet.mockResolvedValue({ status: "ok", data: { id: "session", requests: [{ id: "r", objective: "QA?", status: "missing_evidence", candidate_ids: [], selected_work_item_id: null }], runs: [sessionRun], artifacts: [] } });
    commands.companyAssistanceGrant.mockResolvedValue({ status: "ok", data: { terms_version: "v1", granted: true } });
    commands.companyAssistanceBrief.mockResolvedValue({ status: "ok", data: { result_status: "partial", requests: [] } });
    commands.companyAssistanceGetRun.mockResolvedValue({ status: "ok", data: runView });
    render(<CompanyContext />);
    expect(await screen.findByRole("heading", { name: "Assistance session" })).toBeTruthy();
    expect(screen.getByText(/Assistance consent is not active/)).toBeTruthy();
    expect(screen.queryByLabelText("Clarification")).toBeNull();
    expect(screen.queryByRole("button", { name: "Start investigation" })).toBeNull();
    expect(commands.companyAssistanceBrief).not.toHaveBeenCalled();
    expect(commands.companyAssistanceGetRun).toHaveBeenCalledTimes(1);
    expect(commands.companyAssistanceGetRun).toHaveBeenCalledWith("session", "run");
    fireEvent.click(screen.getByRole("button", { name: "Renew consent" }));
    expect(await screen.findByText(/Business result · partial/)).toBeTruthy();
    expect(commands.companyAssistanceBrief).toHaveBeenCalledWith("session");
    expect(commands.companyAssistanceGetRun).toHaveBeenCalledWith("session", "run");
    fireEvent.click(screen.getByRole("button", { name: "Investigation", exact: true }));
    expect(screen.getByRole("button", { name: "Start investigation" })).toBeTruthy();
    expect(screen.getByLabelText("Clarification")).toBeTruthy();
  });

  it("renders investigation findings separately from the initial brief with citations and gaps", async () => {
    commands.companyAssistanceConsent.mockResolvedValue({ status: "ok", data: { terms_version: "v1", granted: true } });
    commands.companyAssistanceHistory.mockResolvedValue({ status: "ok", data: [historyEntry] });
    commands.companyAssistanceGet.mockResolvedValue({ status: "ok", data: { id: "session", requests: [], runs: [sessionRun], artifacts: [] } });
    commands.companyAssistanceBrief.mockResolvedValue({ status: "ok", data: { result_status: "partial", requests: [] } });
    commands.companyAssistanceGetRun.mockResolvedValue({
      status: "ok",
      data: {
        ...runView,
        findings: {
          result_status: "partial",
          requests: [{
            id: "request",
            objective: "Will the fix ship?",
            status: "partial",
            facts: [{ aspect: "qa", state: "passed", knowledge_state: "confirmed", applicability: "current", evidence_ids: ["evidence-1"] }],
            obligations: [],
            evidence: [],
            gaps: [{ field: "deployment", suggested_action: "Confirm deployment." }],
            followups: [{ question: "Ask QA for signoff.", recipient: "QA" }],
            investigation_leads: [{ text: "QA signoff is pending.", provider: "fixture", source_id: "source-1" }],
          }],
        },
      },
    });
    commands.companyEvidenceGet.mockResolvedValue({
      status: "ok",
      data: { id: "evidence-1", text: "QA passed.", type: "message" },
    });
    render(<CompanyContext />);
    fireEvent.click(await screen.findByRole("button", { name: "Investigation", exact: true }));
    expect(await screen.findByRole("heading", { name: "Investigation findings" })).toBeTruthy();
    expect(screen.getByText(/qa · passed · confirmed · current/)).toBeTruthy();
    expect(screen.getByText("QA signoff is pending.")).toBeTruthy();
    expect(screen.getByText("Confirm deployment.")).toBeTruthy();
    expect(screen.getByText(/Ask QA for signoff\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "View investigation evidence" }));
    await waitFor(() => expect(commands.companyEvidenceGet).toHaveBeenCalledWith("evidence-1"));
  });

  it("loads older history pages with load-more", async () => {
    const firstPage = Array.from({ length: 20 }, (_, index) => ({
      ...historyEntry,
      id: `session-${index}`,
      title: `Session ${index}`,
    }));
    const older = { ...historyEntry, id: "older", title: "Older session" };
    commands.companyAssistanceConsent.mockResolvedValue({ status: "ok", data: { terms_version: "v1", granted: true } });
    commands.companyAssistanceHistory.mockImplementation((offset: number | null) =>
      Promise.resolve({ status: "ok", data: offset === 20 ? [older] : firstPage }),
    );
    commands.companyAssistanceGet.mockResolvedValue({ status: "ok", data: { id: "session-0", requests: [], runs: [], artifacts: [] } });
    commands.companyAssistanceBrief.mockResolvedValue({ status: "ok", data: { result_status: "partial", requests: [] } });
    render(<CompanyContext />);
    fireEvent.click(await screen.findByRole("button", { name: "Load more history" }));
    expect(await screen.findByRole("button", { name: /Older session/ })).toBeTruthy();
    expect(commands.companyAssistanceHistory).toHaveBeenCalledWith(20);
  });

  it("reuses one idempotency key when a run start is retried", async () => {
    commands.companyAssistanceConsent.mockResolvedValue({ status: "ok", data: { terms_version: "v1", granted: true } });
    commands.companyAssistanceHistory.mockResolvedValue({ status: "ok", data: [{ ...historyEntry, runs: [], artifacts: [] }] });
    commands.companyAssistanceGet.mockResolvedValue({ status: "ok", data: { id: "session", requests: [], runs: [], artifacts: [] } });
    commands.companyAssistanceBrief.mockResolvedValue({ status: "ok", data: { result_status: "partial", requests: [] } });
    commands.companyAssistanceStartRun
      .mockResolvedValueOnce({ status: "error", error: "Invalid request or changed processing terms." })
      .mockResolvedValueOnce({ status: "ok", data: { id: "run" } });
    commands.companyAssistanceGetRun.mockResolvedValue({ status: "ok", data: { id: "run", session_id: "session", status: "failed", stage: "failed", attempt: 1, failure_code: "context_unavailable", result_status: null } });
    render(<CompanyContext />);
    fireEvent.click(await screen.findByRole("button", { name: "Investigation", exact: true }));
    const start = await screen.findByRole("button", { name: "Start investigation" });
    fireEvent.click(start);
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid request or changed processing terms.");
    fireEvent.click(screen.getByRole("button", { name: "Start investigation" }));
    expect(await screen.findByText(/Execution state · failed · failed · attempt 1/)).toBeTruthy();
    expect(commands.companyAssistanceStartRun).toHaveBeenCalledTimes(2);
    const firstKey = commands.companyAssistanceStartRun.mock.calls[0][1];
    const secondKey = commands.companyAssistanceStartRun.mock.calls[1][1];
    expect(firstKey).toBe(secondKey);
    expect(screen.getByRole("button", { name: "Retry investigation" })).toBeTruthy();
  });
});
