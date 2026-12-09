"use client";
import { useQuery } from "@tanstack/react-query";
import { Stat } from "./bits";
import { api } from "@/lib/client/api";
import { dur, n } from "@/lib/format";

interface P {
  n: number;
  p50: number | null;
  p95: number | null;
}
export interface FinalityStatsView {
  window: string;
  samples: number;
  lagBlocks: P;
  lagSeconds: P;
  timeToVerifiedSec: P;
  timeToVirtualizedSec: P;
  avgBlockTimeSec: number | null;
  payments: Record<string, P>;
  series: Array<{ t: number; lagBlocks: number; lagSeconds: number }>;
}

export function useStats(window: "1h" | "24h") {
  return useQuery({ queryKey: ["stats", window], queryFn: () => api<FinalityStatsView>(`/api/finality/stats?window=${window}`), refetchInterval: 15_000 });
}

export function LiveNumbers() {
  const { data } = useStats("24h");
  return (
    <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label="Soft zone, median (24 h)" value={dur(data?.lagSeconds.p50)} tone="soft" hint={`${n(data?.lagBlocks.p50)} blocks`} />
      <Stat label="Soft zone, p95 (24 h)" value={dur(data?.lagSeconds.p95)} tone="soft" hint={`${n(data?.lagBlocks.p95)} blocks`} />
      <Stat label="Block → verified, median" value={dur(data?.timeToVerifiedSec.p50)} tone="final" hint={`p95 ${dur(data?.timeToVerifiedSec.p95)}`} />
      <Stat label="Avg block time" value={data?.avgBlockTimeSec ? `${data.avgBlockTimeSec.toFixed(2)} s` : "—"} hint={`${n(data?.samples)} samples`} />
    </div>
  );
}
