"use client";
import { useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Search } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardHint, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ErrorNote, Stat } from "@/components/bits";
import { EvidenceList, Ladder } from "@/components/Ladder";
import { SoftZone } from "@/components/SoftZone";
import { useStats } from "@/components/LiveNumbers";
import { api } from "@/lib/client/api";
import { useFinalityNow, type FinalityView } from "@/lib/client/hooks";
import { cn } from "@/lib/cn";
import { dur, n } from "@/lib/format";

export function MonitorClient() {
  const [window, setWindow] = useState<"1h" | "24h">("1h");
  const { data: s, error } = useStats(window);
  const { data: now } = useFinalityNow();
  const [hash, setHash] = useState("");
  const [lookup, setLookup] = useState<string | null>(null);
  const tx = useQuery({
    queryKey: ["txf", lookup],
    enabled: Boolean(lookup),
    queryFn: () => api<FinalityView & { explorer: string }>(`/api/tx/${lookup}/finality`),
    refetchInterval: (q) => (q.state.data?.stage === "VERIFIED" ? false : 5000),
  });
  const series = (s?.series ?? []).map((p) => ({ ...p, min: Math.round(p.lagSeconds / 6) / 10, time: new Date(p.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) }));

  return (
    <div className="shell mt-10 space-y-6" id="tour-monitor">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Source: {now?.source ?? "…"} · sampled every 10 s</p>
          <h1 className="mt-2 text-3xl font-semibold">Aevum finality, measured</h1>
          <p className="mt-2 max-w-2xl text-fg-2">Head, sequenced, virtualized and verified batches straight from Aevum&apos;s RPC. The amber gap is how far a payment has to travel before it is final.</p>
        </div>
        <div className="flex rounded-lg border border-ink-600 p-0.5 text-sm" role="tablist" aria-label="Window">
          {(["1h", "24h"] as const).map((w) => (
            <button key={w} role="tab" aria-selected={window === w} onClick={() => setWindow(w)} className={cn("rounded-md px-3 py-1", window === w ? "bg-ink-700 text-fg" : "text-muted")}>
              {w}
            </button>
          ))}
        </div>
      </div>
      <ErrorNote error={error} />
      <SoftZone />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Head block" value={n(now?.head)} hint={`batch #${n(now?.batch)}`} />
        <Stat label="Posted to L1 batch" value={n(now?.virtualBatch)} tone="soft" hint="virtualized: batch data on L1" />
        <Stat label="Verified batch" value={n(now?.verifiedBatch)} tone="final" hint={`block #${n(now?.consolidatedBlock)}`} />
        <Stat label="Soft zone now" value={dur(now?.lagSeconds)} tone="soft" hint={`${n(now?.lagBlocks)} blocks`} />
      </div>

      <Card>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <CardTitle>Soft zone over the last {window}</CardTitle>
          <CardHint>
            p50 {dur(s?.lagSeconds.p50)} · p95 {dur(s?.lagSeconds.p95)} · {n(s?.samples)} samples
          </CardHint>
        </div>
        <div className="mt-4 h-64" role="img" aria-label={`Soft-zone lag in minutes over the last ${window}; median ${dur(s?.lagSeconds.p50)}`}>
          {series.length > 1 ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                <defs>
                  <linearGradient id="soft" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor="#f2b13d" stopOpacity={0.5} />
                    <stop offset="100%" stopColor="#f2b13d" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#192231" vertical={false} />
                <XAxis dataKey="time" stroke="#6a778c" fontSize={11} tickLine={false} minTickGap={40} />
                <YAxis stroke="#6a778c" fontSize={11} tickLine={false} unit=" min" width={56} />
                <Tooltip contentStyle={{ background: "#111925", border: "1px solid #34425a", borderRadius: 10, fontSize: 12 }} formatter={(v) => [`${v} min`, "soft zone"]} />
                <Area type="stepAfter" dataKey="min" stroke="#f2b13d" fill="url(#soft)" strokeWidth={1.6} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-sm text-muted">Collecting samples… the keeper records one every 10 seconds.</p>
          )}
        </div>
        <p className="mt-3 text-xs text-muted">The saw-tooth is real: validators verify batches in bursts, so the soft zone grows steadily and then drops in one step.</p>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardTitle>Time to each stage (tracked payments)</CardTitle>
          <table className="mt-4 w-full text-sm">
            <thead>
              <tr className="text-left font-mono text-[11px] uppercase tracking-wider text-muted">
                <th className="pb-2 font-normal">After Paid</th>
                <th className="pb-2 font-normal">n</th>
                <th className="pb-2 font-normal">p50</th>
                <th className="pb-2 font-normal">p95</th>
              </tr>
            </thead>
            <tbody className="num">
              {["BATCHED", "VIRTUALIZED", "VERIFIED", "SETTLED"].map((k) => (
                <tr key={k} className="border-t border-ink-700">
                  <td className={cn("py-2", k === "VERIFIED" || k === "SETTLED" ? "text-final-2" : "text-soft-2")}>{k}</td>
                  <td>{n(s?.payments?.[k]?.n)}</td>
                  <td>{dur(s?.payments?.[k]?.p50)}</td>
                  <td>{dur(s?.payments?.[k]?.p95)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <CardHint className="mt-3">Block produced → verified frontier covers it: p50 {dur(s?.timeToVerifiedSec.p50)}, p95 {dur(s?.timeToVerifiedSec.p95)}.</CardHint>
        </Card>
        <Card>
          <CardTitle>Check any Aevum transaction</CardTitle>
          <form
            className="mt-4 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (/^0x[0-9a-fA-F]{64}$/.test(hash.trim())) setLookup(hash.trim());
            }}
          >
            <label className="sr-only" htmlFor="txh">Transaction hash</label>
            <input id="txh" value={hash} onChange={(e) => setHash(e.target.value)} placeholder="0x… transaction hash" className="h-10 min-w-0 flex-1 rounded-lg border border-ink-600 bg-ink-950 px-3 font-mono text-sm" />
            <Button type="submit" variant="secondary">
              <Search /> Check
            </Button>
          </form>
          <div className="mt-4 space-y-3">
            <ErrorNote error={tx.error} />
            {tx.data && <Ladder stage={tx.data.stage} finality={tx.data} paidTx={lookup} compact />}
            <EvidenceList finality={tx.data} />
          </div>
        </Card>
      </div>
    </div>
  );
}
