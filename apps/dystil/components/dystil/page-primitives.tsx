"use client";

import type { ReactNode } from "react";

export function PageHeading({ title, description }: { title: string; description: ReactNode }) {
  return <header><h1 tabIndex={-1} className="text-balance text-[31px] font-normal leading-[1.22] tracking-[-0.035em] text-ink">{title}</h1><p className="mt-[20px] max-w-[780px] text-base leading-relaxed text-ink-3">{description}</p></header>;
}

export function TextAction({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <button type="button" onClick={onClick} className="shrink-0 rounded-lg border border-line-2c bg-paper px-3 py-2 text-sm font-medium text-green-deep hover:bg-sage-tint focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1d9e75]">{children}</button>;
}

export function PrivacyCard({ title, action, accent = false, children }: { title: string; action?: ReactNode; accent?: boolean; children: ReactNode }) {
  return <section className={`mt-[13px] rounded-[12px] border bg-paper px-[21px] py-[18px] ${accent ? "border-[#c9e7db]" : "border-line-2b"}`}><div className="flex items-start justify-between gap-6"><div className="min-w-0 flex-1"><h2 className={`text-[18px] font-medium ${accent ? "text-[#0f6e56]" : "text-[#1a1c20]"}`}>{title}</h2><div className="mt-[6px] text-[16px] leading-[1.6] text-[#60636b]">{children}</div></div>{action}</div></section>;
}

export function ChipRow({ items, activeItems = [] }: { items: string[]; activeItems?: readonly string[] }) {
  const active = new Set(activeItems);
  return <div className="mt-[14px] flex flex-wrap gap-[8px]">{items.map((item) => <span key={item} className={`rounded-full border px-[13px] py-[6px] text-[14px] ${active.has(item) ? "border-[#c9e7db] bg-[#f3f8f5] font-medium text-[#0f6e56]" : "border-[#e1e1dc] text-[#60636b]"}`}>{item}</span>)}</div>;
}
