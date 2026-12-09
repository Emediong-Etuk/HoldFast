import { z } from "zod";
import { loadSamples, paymentStageStats, statsFromDb } from "@holdfast/server";
import { ctx, handle, json } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const W = { "1h": 3600_000, "24h": 86400_000 } as const;

/** Windowed stats: lag p50/p95, time-to-verified, time-to-stage for tracked payments, and a chart series. */
export const GET = handle(async (req) => {
  const window = z.enum(["1h", "24h"]).default("1h").parse(new URL(req.url).searchParams.get("window") ?? undefined);
  const x = await ctx(req);
  const ms = W[window];
  const now = Date.now();
  const st = statsFromDb(x.db, ms, now);
  const raw = loadSamples(x.db, now - ms);
  const step = Math.max(1, Math.floor(raw.length / 240));
  const series = raw.filter((_s, i) => i % step === 0).map((s) => ({ t: s.t, lagBlocks: s.head - s.consolidatedBlock, lagSeconds: s.headTs - s.consolidatedTs }));
  return json({ window, ...st, payments: paymentStageStats(x.db, now - ms), series }, { headers: { "cache-control": "public, max-age=5" } });
});
