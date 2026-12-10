"use client";
import Link from "next/link";
import { useFinalityNow } from "@/lib/client/hooks";
import { dur, n } from "@/lib/format";

/** Always-visible live frontier: how much of Aevum is still soft right now. */
export function FinalityPill() {
  const { data, isError } = useFinalityNow();
  if (isError) return <span className="rounded-full border border-alarm-line bg-alarm-bg px-3 py-1 font-mono text-[11px] text-alarm">RPC unavailable</span>;
  return (
    <Link
      href="/monitor"
      id="tour-pill"
      className="group hidden items-center gap-2 rounded-full border border-ink-600 bg-ink-850 px-3 py-1 font-mono text-[11px] text-fg-2 no-underline hover:border-ink-500 hover:no-underline md:inline-flex"
      title="Blocks above the verified frontier can still be rolled back. Click for the live monitor."
    >
      <span className="inline-flex items-center gap-1.5">
        <span className="size-1.5 animate-pulse-soft rounded-full bg-soft" aria-hidden />
        <span className="text-soft-2">soft {data ? `${n(data.lagBlocks)} blk · ${dur(data.lagSeconds)}` : "…"}</span>
      </span>
      <span className="hidden text-ink-500 xl:inline">|</span>
      <span className="hidden items-center gap-1.5 xl:inline-flex">
        <span className="size-1.5 rounded-full bg-final" aria-hidden />
        <span className="text-final-2">verified #{data ? n(data.consolidatedBlock) : "…"}</span>
      </span>
    </Link>
  );
}
