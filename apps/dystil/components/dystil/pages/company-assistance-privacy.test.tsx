import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CompanyAssistancePrivacy } from "./company-assistance-privacy";

const commands = vi.hoisted(() => ({
  companyAssistanceConsent: vi.fn(),
  companyAssistanceHistory: vi.fn(),
  companyAssistanceWithdrawConsent: vi.fn(),
  companyAssistanceGrant: vi.fn(),
  companyAssistanceDelete: vi.fn(),
  companyAssistanceDeleteAll: vi.fn(),
}));
vi.mock("@/lib/utils/tauri", () => ({ commands }));

const now = "2026-12-21T10:00:00Z";
const entry = {
  id: "session", title: "Reconstruct context", objective: "reconstruct_context", request_count: 1,
  created_at: now, last_activity: now, runs: [], artifacts: [],
};

describe("Private assistance privacy controls", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    commands.companyAssistanceConsent.mockResolvedValue({ status: "ok", data: { terms_version: "v1", granted: true } });
    commands.companyAssistanceHistory.mockResolvedValue({ status: "ok", data: [entry] });
  });

  it("withdraws consent separately from deleting one session", async () => {
    commands.companyAssistanceWithdrawConsent.mockResolvedValue({ status: "ok", data: { terms_version: "v1", granted: false } });
    commands.companyAssistanceConsent
      .mockResolvedValueOnce({ status: "ok", data: { terms_version: "v1", granted: true } })
      .mockResolvedValue({ status: "ok", data: { terms_version: "v1", granted: false } });
    commands.companyAssistanceDelete.mockResolvedValue({ status: "ok", data: null });
    render(<CompanyAssistancePrivacy />);
    expect(await screen.findByText(/Consent status · active/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw assistance consent" }));
    expect(await screen.findByText(/Consent status · withdrawn/)).toBeTruthy();
    expect(commands.companyAssistanceDelete).not.toHaveBeenCalled();
    commands.companyAssistanceHistory.mockResolvedValue({ status: "ok", data: [] });
    fireEvent.click(screen.getByRole("button", { name: "Delete Reconstruct context session" }));
    expect(await screen.findByText("No assistance sessions stored.")).toBeTruthy();
    expect(commands.companyAssistanceDelete).toHaveBeenCalledWith("session");
    expect(commands.companyAssistanceWithdrawConsent).toHaveBeenCalledTimes(1);
  });

  it("deletes all assistance history only after confirmation", async () => {
    commands.companyAssistanceDeleteAll.mockResolvedValue({ status: "ok", data: { deleted: 1 } });
    render(<CompanyAssistancePrivacy />);
    expect(await screen.findByText(/Reconstruct context/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete all assistance history" }));
    expect(commands.companyAssistanceDeleteAll).not.toHaveBeenCalled();
    commands.companyAssistanceHistory.mockResolvedValue({ status: "ok", data: [] });
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete all history" }));
    await waitFor(() => expect(commands.companyAssistanceDeleteAll).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("No assistance sessions stored.")).toBeTruthy();
  });
});
