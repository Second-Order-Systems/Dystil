"use client";

import Link from "next/link";
import { useCompanyBrainAvailable } from "@/components/auth/session-provider";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";

export default function OnboardingPage() {
  const companyBrainAvailable = useCompanyBrainAvailable();
  return (
    <>
      {companyBrainAvailable && <Link className="fixed right-6 top-4 z-50 underline" href="/home">Back to Context</Link>}
      <OnboardingWizard />
    </>
  );
}
