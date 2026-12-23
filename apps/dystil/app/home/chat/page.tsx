"use client";

import Link from "next/link";
import { Eye } from "lucide-react";
import { useCompanyBrainAvailable } from "@/components/auth/session-provider";
import { buttonVariants } from "@/components/ui/button";
import { useSearchParams } from "next/navigation";

import { AskForFix } from "@/components/dystil/pages/ask-for-fix";

export default function NewChatPage() {
  const searchParams = useSearchParams();
  const companyBrainAvailable = useCompanyBrainAvailable();
  const sessionId = searchParams.get("session");
  return (
    <div className="px-8 py-8">
      {companyBrainAvailable && <div className="mx-auto mb-6 max-w-[900px] space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/home" className="text-sm font-medium text-green-deep underline underline-offset-4">← Back to Company Brain</Link>
          <Link href="/onboarding" className={buttonVariants({ variant: "outline", size: "sm" })}><Eye size={15} /> Set up observation</Link>
        </div>
        <section className="rounded-xl border border-sage-border bg-sage-tint p-4 text-sage-dark">
          <h2 className="text-sm font-semibold">Ask for a Fix · Find repeatable work</h2>
          <p className="mt-1 text-sm leading-relaxed">Describe a repetitive workflow, clarify what happens, and confirm what Dystil should watch for as approved desktop activity becomes available.</p>
        </section>
      </div>}
      <AskForFix
        initialText={searchParams.get("initial") ?? ""}
        sessionId={sessionId ?? undefined}
        readOnly={searchParams.get("view") === "1"}
        fresh={!sessionId}
      />
    </div>
  );
}
