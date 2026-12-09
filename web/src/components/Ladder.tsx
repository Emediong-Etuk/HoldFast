"use client";
import { AnimatePresence, motion } from "motion/react";
import { Check, ExternalLink, RotateCcw } from "lucide-react";
import { useExplorer } from "@/lib/client/config";
import type { FinalityView } from "@/lib/client/hooks";
import { cn } from "@/lib/cn";
import { dur, n, short } from "@/lib/format";
import { LADDER, STAGE_META, rank, toneOf, type LadderStage } from "@/lib/stages";

export interface LadderProps {
  stage: string;
  stageTimes?: Record<string, number>;
  finality?: FinalityView | null;
  paidTx?: string | null;
  settleTx?: string | null;
  etaSec?: number | null;
  resubmits?: number;
  compact?: boolean;
}

function batchTx(f: FinalityView | null | undefined, key: "sendSequencesTxHash" | "verifyBatchTxHash"): string | null {
  for (const e of f?.evidence ?? []) {
    if (e.method === "zkevm_getBatchByNumber" && e.result && typeof e.result === "object") {
      const v = (e.result as Record<string, unknown>)[key];
      if (typeof v === "string" && /^0x[0-9a-f]{64}$/i.test(v) && !/^0x0+$/.test(v)) return v;
    }
  }
  return null;
}

const DOT: Record<string, string> = {
  neutral: "border-ink-500 bg-ink-700 text-fg-2",
  soft: "border-soft bg-soft text-ink-950",
  final: "border-final bg-final text-ink-950",
  alarm: "border-alarm bg-alarm text-ink-950",
};
const TEXT: Record<string, string> = { neutral: "text-fg-2", soft: "text-soft-2", final: "text-final-2", alarm: "text-alarm" };

/** The finality ladder. A step lights up only when the chain says so; each step names its evidence. */
export function Ladder({ stage, stageTimes = {}, finality, paidTx, settleTx, etaSec, resubmits = 0, compact }: LadderProps) {
  const ex = useExplorer();
  const trouble = stage === "REORGED" || stage === "DROPPED";
  const cur = trouble ? rank("PAID") - 1 : rank(stage);
  const t0 = stageTimes.PAID ?? stageTimes.PENDING;

  const evidence = (s: LadderStage) => {
    const f = finality;
    switch (s) {
      case "PENDING":
        return paidTx ? <a href={ex.tx(paidTx)}>tx {short(paidTx, 8)} <ExternalLink className="inline size-3" /></a> : null;
      case "PAID":
        return f?.block ? <a href={ex.block(f.block)}>block #{n(f.block)} <ExternalLink className="inline size-3" /></a> : null;
      case "BATCHED":
        return f?.batch ? <span>batch #{n(f.batch)} · <code>zkevm_batchNumberByBlockNumber</code></span> : null;
      case "VIRTUALIZED": {
        const h = batchTx(f, "sendSequencesTxHash");
        return f?.virtualBatch ? <span>virtual #{n(f.virtualBatch)}{h ? <> · L1 {short(h, 8)}</> : null}</span> : null;
      }
      case "VERIFIED": {
        const h = batchTx(f, "verifyBatchTxHash");
        return f?.verifiedBatch ? <span>verified #{n(f.verifiedBatch)}{h ? <> · L1 {short(h, 8)}</> : null} · <code>zkevm_verifiedBatchNumber</code></span> : null;
      }
      case "SETTLED":
        return settleTx ? <a href={ex.tx(settleTx)}>settle tx {short(settleTx, 8)} <ExternalLink className="inline size-3" /></a> : null;
    }
  };

  return (
    <div className="relative" id="tour-ladder">
      <AnimatePresence>
        {trouble && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mb-4 flex items-start gap-3 rounded-xl border border-alarm-line bg-alarm-bg p-3 text-sm text-alarm" role="alert">
            <RotateCcw className="mt-0.5 size-4 shrink-0" />
            <span>
              <strong>{STAGE_META[stage as LadderStage].label}.</strong> {STAGE_META[stage as LadderStage].what}
              {resubmits > 0 && <> Re-submitted {resubmits}×.</>}
            </span>
          </motion.div>
        )}
      </AnimatePresence>
      <ol className="relative">
        {LADDER.map((s, i) => {
          const reached = i <= cur;
          const current = i === cur && s !== "SETTLED";
          const tone = reached ? toneOf(s) : "neutral";
          const at = stageTimes[s];
          const isLast = i === LADDER.length - 1;
          return (
            <li key={s} className={cn("relative grid grid-cols-[28px_1fr] gap-x-3", compact ? "pb-3" : "pb-5", isLast && "pb-0")} data-stage={s} data-reached={reached}>
              {!isLast && (
                <span aria-hidden className="absolute left-[13px] top-7 h-[calc(100%-24px)] w-0.5 overflow-hidden rounded bg-ink-700">
                  <motion.span
                    className={cn("block w-full", i < cur ? (toneOf(LADDER[i + 1]) === "final" ? "bg-final" : "bg-soft") : "bg-transparent")}
                    initial={false}
                    animate={{ height: i < cur ? "100%" : "0%" }}
                    transition={{ duration: 0.6, ease: "easeOut" }}
                  />
                </span>
              )}
              <motion.span
                className={cn("relative z-10 mt-0.5 flex size-7 items-center justify-center rounded-full border-2 font-mono text-[11px]", DOT[tone], !reached && "bg-ink-900")}
                initial={false}
                animate={{ scale: current ? [1, 1.08, 1] : 1 }}
                transition={current ? { repeat: Infinity, duration: 2 } : { duration: 0.2 }}
              >
                {reached ? <Check className="size-3.5" strokeWidth={3} /> : i}
              </motion.span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <span className={cn("font-display font-medium", reached ? TEXT[tone] : "text-faint")}>{STAGE_META[s].label}</span>
                  {reached && at && t0 && s !== "PENDING" && s !== "PAID" && <span className="num font-mono text-[11px] text-muted">+{dur((at - t0) / 1000)}</span>}
                  {current && s !== "VERIFIED" && rank(stage) < rank("VERIFIED") && etaSec ? (
                    <span className="num font-mono text-[11px] text-soft">verified in ~{dur(etaSec)}</span>
                  ) : null}
                </div>
                {!compact && <p className={cn("mt-0.5 text-sm", reached ? "text-fg-2" : "text-faint")}>{STAGE_META[s].what}</p>}
                {reached && <div className="mt-1 font-mono text-[11px] text-muted [&_a]:text-final-2">{evidence(s)}</div>}
              </div>
            </li>
          );
        })}
      </ol>
      {finality?.degraded && <p className="mt-3 text-xs text-soft">RPC data was incomplete on the last read, so the stage was held, not advanced.</p>}
    </div>
  );
}

/** Raw RPC evidence for whoever wants to check it themselves. */
export function EvidenceList({ finality }: { finality: FinalityView | null | undefined }) {
  if (!finality?.evidence?.length) return null;
  return (
    <details className="group rounded-xl border border-ink-700 bg-ink-900 p-3">
      <summary className="cursor-pointer select-none font-mono text-xs text-muted group-open:mb-2">RPC evidence ({finality.evidence.length} calls, source {finality.source})</summary>
      <ul className="space-y-2">
        {finality.evidence.map((e, i) => (
          <li key={i} tabIndex={0} className="overflow-x-auto rounded-lg bg-ink-950 p-2 font-mono text-[11px] leading-relaxed text-fg-2">
            <span className="text-final-2">{e.method}</span>({e.params.map((p) => JSON.stringify(p)).join(", ")}) →{" "}
            <span className="text-muted">{JSON.stringify(e.result)?.slice(0, 400)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
