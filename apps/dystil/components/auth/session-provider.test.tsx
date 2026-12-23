import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DystilSessionProvider, useCompanyBrainAvailable } from "./session-provider";

const fixture = vi.hoisted(() => ({
  replace: vi.fn(),
  available: vi.fn(),
  cloud: true,
  edition: "enterprise",
  refresh: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/home",
  useRouter: () => ({ replace: fixture.replace }),
}));
vi.mock("@/components/auth/login-screen", () => ({ LoginScreen: () => <>Sign in</> }));
vi.mock("@/lib/build-capabilities", () => ({ getBuildCapabilities: async () => ({ cloudAvailable: fixture.cloud }) }));
vi.mock("@/lib/auth-session", () => ({
  bootstrapAuthSession: async () => {},
  subscribeAuthState: () => () => {},
}));
vi.mock("@/lib/auth-store", () => ({
  getAuthState: () => ({ status: "ready", user: { id: "employee", org: { id: "org" } }, device_token_present: true }),
}));
vi.mock("@/lib/app-policy", () => ({ useAppPolicy: () => ({ status: "ready", policy: { edition: fixture.edition } }) }));
vi.mock("@/lib/hooks/use-onboarding-status", () => ({
  useOnboardingStatus: () => ({ phase: "ready", onboarding: { isCompleted: false }, refresh: fixture.refresh }),
}));
vi.mock("@/lib/utils/tauri", () => ({ commands: { companyMemoryAvailable: fixture.available } }));

function Home() {
  return <h1>{useCompanyBrainAvailable() ? "Context" : "Standard Home"}</h1>;
}

describe("Company Brain onboarding", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fixture.edition = "enterprise";
    fixture.cloud = true;
  });

  it("opens Context without completing observation setup for an enrolled employee", async () => {
    fixture.available.mockResolvedValue({ status: "ok", data: true });
    render(<DystilSessionProvider><Home /></DystilSessionProvider>);
    expect(await screen.findByRole("heading", { name: "Context" })).toBeTruthy();
    expect(fixture.replace).not.toHaveBeenCalledWith("/onboarding");
  });

  it("uses existing onboarding when an Enterprise employee is outside the pilot", async () => {
    fixture.available.mockResolvedValue({ status: "error", error: "Unavailable" });
    render(<DystilSessionProvider><Home /></DystilSessionProvider>);
    await waitFor(() => expect(fixture.replace).toHaveBeenCalledWith("/onboarding"));
    expect(screen.queryByRole("heading", { name: "Context" })).toBeNull();
  });

  it("keeps Community onboarding local", async () => {
    fixture.edition = "community";
    fixture.cloud = false;
    render(<DystilSessionProvider><Home /></DystilSessionProvider>);
    await waitFor(() => expect(fixture.replace).toHaveBeenCalledWith("/onboarding"));
    expect(fixture.available).not.toHaveBeenCalled();
  });
});
