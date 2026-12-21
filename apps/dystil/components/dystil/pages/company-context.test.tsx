import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CompanyContext } from "./company-context";

const commands = vi.hoisted(() => ({
  companyAssistanceConsent: vi.fn(),
  companyAssistanceGrant: vi.fn(),
  companyAssistanceCreate: vi.fn(),
  companyAssistanceGet: vi.fn(),
  companyAssistanceBrief: vi.fn(),
  companyAssistanceClarify: vi.fn(),
  companyWorkGet: vi.fn(),
  companyEvidenceGet: vi.fn(),
}));
vi.mock("@/lib/utils/tauri", () => ({ commands }));

describe("Private Company Brain assistance", () => {
  beforeEach(() => vi.resetAllMocks());

  it("keeps pasted input local until explicit opt-in and deliberate submission", async () => {
    commands.companyAssistanceConsent.mockResolvedValueOnce({ status: "ok", data: { terms_version: "v1", granted: false } })
      .mockResolvedValueOnce({ status: "ok", data: { terms_version: "v1", granted: true } });
    commands.companyAssistanceGrant.mockResolvedValue({ status: "ok", data: { terms_version: "v1", granted: true } });
    commands.companyAssistanceCreate.mockResolvedValue({ status: "ok", data: { id: "session" } });
    commands.companyAssistanceGet.mockResolvedValue({ status: "ok", data: { id: "session", requests: [{ id: "r", objective: "QA?", status: "missing_evidence", candidate_ids: [], selected_work_item_id: null }] } });
    commands.companyAssistanceBrief.mockResolvedValue({ status: "ok", data: { result_status: "partial", requests: [{ id: "r", status: "missing_evidence", objective: "QA?", facts: [], obligations: [], gaps: [{ field: "qa", suggested_action: "Confirm QA." }], followups: [] }] } });
    render(<CompanyContext />);
    fireEvent.change(screen.getByLabelText("What are you working on?"), { target: { value: "QA?" } });
    expect(commands.companyAssistanceCreate).not.toHaveBeenCalled();
    expect(commands.companyAssistanceConsent).not.toHaveBeenCalled();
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

  it("keeps the draft and blocks submission when consent is declined", async () => {
    commands.companyAssistanceConsent.mockResolvedValue({ status: "ok", data: { terms_version: "v1", granted: false } });
    render(<CompanyContext />);
    fireEvent.change(screen.getByLabelText("What are you working on?"), { target: { value: "QA?" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
    await screen.findByRole("dialog", { name: "Assistance consent" });
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByLabelText("What are you working on?")).toHaveValue("QA?");
    expect(commands.companyAssistanceGrant).not.toHaveBeenCalled();
    expect(commands.companyAssistanceCreate).not.toHaveBeenCalled();
  });
});
