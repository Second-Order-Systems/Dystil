import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CompanyMemory, EnterpriseHome } from "./company-memory";

const commands = vi.hoisted(() => ({
  companyWorkSearch: vi.fn(),
  companyWorkGet: vi.fn(),
  companyWorkTimeline: vi.fn(),
  companyWorkRelated: vi.fn(),
  companyEvidenceGet: vi.fn(),
}));
const pilot = vi.hoisted(() => ({ available: false }));

vi.mock("@/lib/utils/tauri", () => ({ commands }));
vi.mock("@/components/auth/session-provider", () => ({ useCompanyBrainAvailable: () => pilot.available }));

describe("Enterprise home", () => {
  it("opens Context with Company Memory and preserves explicit Ask and observation setup paths", () => {
    pilot.available = true;
    render(<EnterpriseHome initialText="invoice update"><p>Existing Enterprise home</p></EnterpriseHome>);
    expect(screen.getByRole("heading", { name: "Context" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Search Company Memory" })).toHaveAttribute("href", "/home/memory");
    expect(screen.getByRole("link", { name: "Ask for a Fix" })).toHaveAttribute("href", "/home/chat?initial=invoice%20update");
    expect(screen.getByRole("link", { name: "Set up observation" })).toHaveAttribute("href", "/onboarding");
  });

  it("keeps the existing Enterprise home for organizations outside the pilot", () => {
    pilot.available = false;
    render(<EnterpriseHome initialText=""><p>Existing Enterprise home</p></EnterpriseHome>);
    expect(screen.getByText("Existing Enterprise home")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Context" })).toBeNull();
  });
});

describe("Company Memory", () => {
  beforeEach(() => vi.resetAllMocks());

  it("submits search on demand and opens the exact evidence passage", async () => {
    const evidence = { id: "item:1:1:0:31", effective_at: null, provider: "gmail", text: "I will send an update on Friday." };
    commands.companyWorkSearch.mockResolvedValue({ status: "ok", data: [{ item: { id: "item", description: "Invoice approval", refresh_pending: false } }] });
    commands.companyWorkGet.mockResolvedValue({ status: "ok", data: {
      description: "Invoice approval",
      obligations: [],
      uncertainty: { responsibility_unconfirmed: true },
      statuses: { qa: { status: null, knowledge_state: "disputed", active_claims: ["a", "b"], superseded_by: { old: ["a"] } } },
      state_claims: [
        { id: "old", aspect: "qa", state: "passed", authority_verified: true, applicable: true, evidence_ids: [] },
        { id: "different-release", aspect: "qa", state: "passed", authority_verified: true, applicable: false, evidence_ids: [] },
      ],
    } });
    commands.companyWorkTimeline.mockResolvedValue({ status: "ok", data: [evidence] });
    commands.companyWorkRelated.mockResolvedValue({ status: "ok", data: [] });
    commands.companyEvidenceGet.mockResolvedValue({ status: "ok", data: evidence });
    render(<CompanyMemory />);
    fireEvent.change(screen.getByRole("textbox", { name: "Search Work Items" }), { target: { value: "invoice" } });
    expect(commands.companyWorkSearch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.click(await screen.findByRole("button", { name: "Invoice approval" }));
    expect(await screen.findByText("disputed")).toBeTruthy();
    expect(screen.getByText(/superseded/i)).toBeTruthy();
    expect(screen.getByText(/different scope/i)).toBeTruthy();
    expect(screen.getAllByText("unconfirmed")).toHaveLength(2);
    expect(screen.queryByText(evidence.text)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /passage 1/i }));
    expect(await screen.findByText(evidence.text)).toBeTruthy();
    expect(commands.companyEvidenceGet).toHaveBeenCalledWith(evidence.id);
  });

  it("shows a connection error and lets the employee retry to an empty result", async () => {
    commands.companyWorkSearch.mockResolvedValueOnce({ status: "error", error: "Could not reach Company Memory." });
    commands.companyWorkSearch.mockResolvedValueOnce({ status: "ok", data: [] });
    render(<CompanyMemory />);
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach Company Memory.");
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByRole("status")).toHaveTextContent("No matching Work Items.");
  });
});
