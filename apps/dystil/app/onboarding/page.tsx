"use client";

import Link from "next/link";
import { useCompanyBrainAvailable } from "@/components/auth/session-provider";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";

export default function OnboardingPage() {
  const companyBrainAvailable = useCompanyBrainAvailable();
  return (
    <>
      {companyBrainAvailable && <Link className="fixed right-6 top-4 z-50 rounded-lg border border-line-2b bg-paper px-3 py-2 text-sm font-medium text-green-deep hover:bg-recessed" href="/home">Back to Context</Link>}
      <OnboardingWizard />
    </>
  );
}
