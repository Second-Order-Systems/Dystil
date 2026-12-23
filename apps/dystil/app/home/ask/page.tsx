"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { useCompanyBrainAvailable } from "@/components/auth/session-provider";
import { useAppPolicy } from "@/lib/app-policy";

/** Keeps existing Ask links working while conversations live at /home/chat. */
export default function AskPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { policy } = useAppPolicy();
  const companyBrainAvailable = useCompanyBrainAvailable();
  const initial = searchParams.get("initial");
  useEffect(() => {
    if (!policy) return;
    const target = policy.askBackend === "cloud" && !companyBrainAvailable ? "/home" : "/home/chat";
    router.replace(initial ? `${target}?initial=${encodeURIComponent(initial)}` : target);
  }, [companyBrainAvailable, initial, policy, router]);
  return null;
}
