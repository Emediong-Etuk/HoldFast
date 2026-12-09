"use client";
import { motion } from "motion/react";
import { useFinalityNow } from "@/lib/client/hooks";
import { dur, n } from "@/lib/format";

/**
 * The chain as a strip: teal up to the verified frontier, amber from there to the head.
 * The strip shows the last ~2.5× the current lag so the soft zone is always visible to scale.
 */
export function SoftZone() {
  const { data } = useFinalityNow();
  const lag = data?.lagBlocks ?? 0;
  const span = Math.max(lag * 2.5, 1000);
  const softPct = data ? Math.min(100, (lag / span) * 100) : 40;
  const cells = 60;
  const softCells = Math.round((softPct / 100) * cells);
  return (
    <figure className="rounded-2xl border border-ink-700 bg-ink-900/80 p-5" aria-label="Live finality strip">
      <div className="flex items-baseline justify-between gap-3 font-mono text-[11px] text-muted">
        <span>← older blocks</span>
        <span>head #{data ? n(data.head) : "…"} →</span>
      </div>
      <div className="mt-2 flex gap-[3px]" aria-hidden>
        {Array.from({ length: cells }, (_, i) => {
          const soft = i >= cells - softCells;
          return (
            <motion.span
              key={i}
              className={soft ? "h-10 flex-1 rounded-[3px] bg-soft/80" : "h-10 flex-1 rounded-[3px] bg-final/70"}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: soft ? [0.55, 1, 0.55] : 1, y: 0 }}
              transition={soft ? { repeat: Infinity, duration: 2.4, delay: (i % 7) * 0.12 } : { duration: 0.3, delay: i * 0.006 }}
            />
          );
        })}
      </div>
      <figcaption className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <span className="text-final-2">
          <span className="font-mono text-xs text-muted">VERIFIED up to</span> #{data ? n(data.consolidatedBlock) : "…"}
          <span className="block text-xs text-muted">validators signed it; cannot roll back</span>
        </span>
        <span className="text-soft-2 sm:text-right">
          <span className="font-mono text-xs text-muted">SOFT ZONE</span> {data ? `${n(lag)} blocks · ${dur(data.lagSeconds)}` : "…"}
          <span className="block text-xs text-muted">in blocks, not yet verified: can still roll back</span>
        </span>
      </figcaption>
    </figure>
  );
}
