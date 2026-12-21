import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CompanyDraft } from "./company-draft";

const commands = vi.hoisted(() => ({
  companyAssistanceContacts: vi.fn(),
  companyAssistanceContactSuggestions: vi.fn(),
  companyAssistancePrepareArtifacts: vi.fn(),
  companyAssistanceGetArtifact: vi.fn(),
  companyAssistanceRefreshArtifact: vi.fn(),
  companyAssistanceEditArtifact: vi.fn(),
}));
vi.mock("@/lib/utils/tauri", () => ({ commands }));

const now = "2026-12-21T10:00:00Z";
const contact = {
  id: "contact",
  customer_id: "customer-acme",
  name: "Acme Contact",
  email: "contact@acme.test",
};
const draftRef = {
  id: "draft",
  revision: 1,
  kind: "customer_draft",
  validation_status: "review_ready",
  created_at: now,
};
const briefRef = {
  id: "brief",
  revision: 1,
  kind: "internal_brief",
  validation_status: "review_ready",
  created_at: now,
};

function draftView(overrides: Record<string, unknown> = {}) {
  return {
    id: "draft",
    revision: 1,
    kind: "customer_draft",
    audience: { type: "customer", customer_id: "customer-acme", recipient_ids: ["contact"] },
    context_version: "context",
    validation_status: "review_ready",
    content: {
      paragraphs: [
        "Thanks for your message.",
        "I don’t have a confirmed release date or scope to share yet.",
      ],
      answer_status: "partial",
    },
    claims: [],
    review_required: true,
    ...overrides,
  };
}

function briefView() {
  return {
    id: "brief",
    revision: 1,
    kind: "internal_brief",
    audience: { type: "internal", customer_id: null, recipient_ids: [] },
    context_version: "context",
    validation_status: "review_ready",
    content: {
      requests: [
        {
          id: "request",
          objective: "QA?",
          status: "partial",
          facts: [],
          obligations: [],
          evidence: [],
          gaps: [{ field: "qa", suggested_action: "Confirm QA." }],
          followups: [],
        },
      ],
    },
    claims: [],
    review_required: true,
  };
}

const writeText = vi.fn();

describe("Recipient-safe customer drafts", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    writeText.mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    commands.companyAssistanceContactSuggestions.mockResolvedValue({ status: "ok", data: [] });
    commands.companyAssistanceContacts.mockResolvedValue({ status: "ok", data: [contact] });
    commands.companyAssistanceGetArtifact.mockResolvedValue({ status: "ok", data: draftView() });
    commands.companyAssistancePrepareArtifacts.mockResolvedValue({
      status: "ok",
      data: {
        result_status: "partial",
        processing_mode: "deterministic",
        recipient_status: "verified",
        artifacts: [draftView()],
      },
    });
    commands.companyAssistanceEditArtifact.mockResolvedValue({ status: "ok", data: draftView() });
    commands.companyAssistanceRefreshArtifact.mockResolvedValue({ status: "ok", data: draftView() });
  });

  it("suggests a contact from submitted email and requires explicit confirmation before preparing", async () => {
    commands.companyAssistanceContactSuggestions.mockResolvedValue({
      status: "ok",
      data: [contact],
    });
    render(
      <CompanyDraft
        sessionId="session"
        artifacts={[]}
        granted
        suggestionText={"From: contact@acme.test\nWill the fix ship Friday?"}
      />,
    );
    await screen.findByText("Suggested from submitted email");
    expect(screen.queryByText("Confirmed recipients")).toBeNull();
    expect(commands.companyAssistancePrepareArtifacts).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm suggested contact" }));
    expect(screen.getByText("Confirmed recipients")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Prepare documents" }));
    await waitFor(() =>
      expect(commands.companyAssistancePrepareArtifacts).toHaveBeenCalledWith(
        "session",
        "customer-acme",
        ["contact"],
      ),
    );
    expect(await screen.findByLabelText("Draft paragraph 1")).toHaveValue(
      "Thanks for your message.",
    );
    expect(screen.getByText("Documents prepared.")).toBeTruthy();
  });

  it("holds an unsupported edit for review and refreshes to a newly validated revision", async () => {
    commands.companyAssistanceEditArtifact.mockResolvedValue({
      status: "ok",
      data: draftView({
        revision: 2,
        validation_status: "needs_review",
        content: {
          paragraphs: ["Unsupported new sentence."],
          answer_status: "partial",
          unsupported_paragraphs: [0],
        },
      }),
    });
    commands.companyAssistanceRefreshArtifact.mockResolvedValue({
      status: "ok",
      data: draftView({
        revision: 3,
        content: {
          paragraphs: ["Thanks for your message.", "I don’t have a confirmed release date or scope to share yet."],
          answer_status: "partial",
        },
      }),
    });
    render(<CompanyDraft sessionId="session" artifacts={[draftRef]} granted />);
    const first = await screen.findByLabelText("Draft paragraph 1");
    fireEvent.change(first, { target: { value: "Unsupported new sentence." } });
    fireEvent.click(screen.getByRole("button", { name: "Save revision" }));
    await waitFor(() =>
      expect(commands.companyAssistanceEditArtifact).toHaveBeenCalledWith(
        "session",
        "draft",
        1,
        ["Unsupported new sentence.", "I don’t have a confirmed release date or scope to share yet."],
      ),
    );
    expect(
      await screen.findByText(/Unsupported paragraphs · 1\. This revision is held for review\./),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy draft" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh draft" }));
    await waitFor(() =>
      expect(commands.companyAssistanceRefreshArtifact).toHaveBeenCalledWith("session", "draft"),
    );
    expect(await screen.findByText(/customer draft · revision 3/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy draft" })).toBeEnabled();
  });

  it("revalidates on focus, hides a revoked draft, and keeps internal documents accessible", async () => {
    commands.companyAssistanceGetArtifact.mockImplementation((_sessionId, artifactId) =>
      Promise.resolve({
        status: "ok",
        data: artifactId === "brief" ? briefView() : draftView(),
      }),
    );
    render(
      <CompanyDraft sessionId="session" artifacts={[draftRef, briefRef]} granted />,
    );
    await screen.findByLabelText("Draft paragraph 1");
    commands.companyAssistanceGetArtifact.mockResolvedValue({
      status: "ok",
      data: draftView({
        validation_status: "disclosure_blocked",
        status_detail: "The recipient audience is no longer verified.",
        content: null,
      }),
    });
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(
      await screen.findByText("The recipient audience is no longer verified."),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Draft paragraph 1")).toBeNull();
    expect(screen.getByRole("button", { name: "Copy draft" })).toBeDisabled();
    commands.companyAssistanceGetArtifact.mockResolvedValue({
      status: "ok",
      data: briefView(),
    });
    fireEvent.click(
      screen.getByRole("button", { name: "internal brief · revision 1 · review ready" }),
    );
    expect(await screen.findByText("Confirm QA.")).toBeTruthy();
    expect(screen.queryByText("Draft hidden until fresh validation succeeds.")).toBeNull();
  });

  it("revalidates before copying and hides the draft when offline until fresh validation succeeds", async () => {
    render(<CompanyDraft sessionId="session" artifacts={[draftRef]} granted />);
    await screen.findByLabelText("Draft paragraph 1");
    commands.companyAssistanceGetArtifact.mockResolvedValue({
      status: "error",
      error: "Could not reach Company Memory. Check your connection and retry.",
    });
    fireEvent.click(screen.getByRole("button", { name: "Copy draft" }));
    expect(
      await screen.findByText("Draft hidden until fresh validation succeeds."),
    ).toBeTruthy();
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Draft paragraph 1")).toBeNull();
    expect(screen.getByRole("button", { name: "Copy draft" })).toBeDisabled();
    commands.companyAssistanceGetArtifact.mockResolvedValue({
      status: "ok",
      data: draftView(),
    });
    fireEvent.click(screen.getByRole("button", { name: "Recheck draft" }));
    expect(await screen.findByLabelText("Draft paragraph 1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy draft" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Copy draft" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        "Thanks for your message.\n\nI don’t have a confirmed release date or scope to share yet.",
      ),
    );
  });

  it("reopens a saved revision after restart and gates copy on fresh review-ready validation", async () => {
    commands.companyAssistanceGetArtifact.mockResolvedValueOnce({
      status: "ok",
      data: draftView(),
    });
    render(<CompanyDraft sessionId="session" artifacts={[draftRef]} granted />);
    expect(await screen.findByLabelText("Draft paragraph 1")).toBeTruthy();
    expect(commands.companyAssistanceGetArtifact).toHaveBeenCalledWith("session", "draft", 1);
    commands.companyAssistanceGetArtifact.mockResolvedValueOnce({
      status: "ok",
      data: draftView({
        validation_status: "needs_review",
        content: {
          paragraphs: ["Unsupported new sentence."],
          answer_status: "partial",
          unsupported_paragraphs: [0],
        },
      }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Copy draft" }));
    expect(
      await screen.findByText("Copy is unavailable until a review-ready revision passes fresh validation."),
    ).toBeTruthy();
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Copy draft" })).toBeDisabled();
    commands.companyAssistanceRefreshArtifact.mockResolvedValue({
      status: "ok",
      data: draftView({ revision: 2 }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Refresh draft" }));
    await screen.findByText(/customer draft · revision 2/);
    commands.companyAssistanceGetArtifact.mockResolvedValueOnce({
      status: "ok",
      data: draftView({ revision: 2 }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Copy draft" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        "Thanks for your message.\n\nI don’t have a confirmed release date or scope to share yet.",
      ),
    );
  });

  it("withholds an unverified customer draft while preserving internal work", async () => {
    commands.companyAssistancePrepareArtifacts.mockResolvedValue({
      status: "ok",
      data: {
        result_status: "partial",
        processing_mode: "deterministic",
        recipient_status: "clarification_required",
        artifacts: [briefView()],
      },
    });
    render(<CompanyDraft sessionId="session" artifacts={[]} granted />);
    fireEvent.change(screen.getByLabelText("Contact search"), { target: { value: "acme" } });
    fireEvent.click(screen.getByRole("button", { name: "Search contacts" }));
    await screen.findByText(/Acme Contact/);
    fireEvent.click(screen.getByRole("button", { name: "Use contact" }));
    fireEvent.click(screen.getByRole("button", { name: "Prepare documents" }));
    expect(
      await screen.findByText("Recipient verification is required; internal documents remain available."),
    ).toBeTruthy();
    expect(await screen.findByText("Confirm QA.")).toBeTruthy();
    expect(screen.queryByText(/customer draft · revision/)).toBeNull();
  });
});
