/**
 * measure-lag.ts — samples Aevum finality every INTERVAL seconds and writes
 * evidence/lag-<timestamp>.json. No keys, public RPC only.
 *
 *   node scripts/measure-lag.ts [minutes=40] [intervalSec=10]
 *
 * Each sample: head block, sequenced/virtual/verified batch, consolidated block,
 * plus head and consolidated block timestamps (seconds behind).
 * Summary: lag in blocks / seconds (p50, p95, min, max) and time-to-verified
 * for every head block observed during the run whose batch verified before the end.
 */
import { writeFileSync, mkdirSync } from "node:fs";

const RPC = process.env.AEVUM_RPC_URL ?? "https://rpc-test.qday.info";
const minutes = Number(process.argv[2] ?? 40);
const intervalSec = Number(process.argv[3] ?? 10);

type Sample = {
  at: string; t: number; head: number; headTs: number; batch: number; virtualBatch: number;
  verifiedBatch: number; consolidatedBlock: number; consolidatedTs: number;
  lagBlocks: number; lagSeconds: number;
};

let id = 0;
async function rpc(method: string, params: unknown[] = []): Promise<unknown> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(RPC, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
        signal: AbortSignal.timeout(15_000),
      });
      const j = (await res.json()) as { result?: unknown; error?: { message: string } };
      if (j.error) throw new Error(`${method}: ${j.error.message}`);
      return j.result;
    } catch (e) {
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt + Math.random() * 300));
      if (attempt === 4) throw e;
    }
  }
  throw new Error("unreachable");
}
const num = (x: unknown) => Number(BigInt(x as string));
const blockTs = async (n: number) =>
  num(((await rpc("eth_getBlockByNumber", ["0x" + n.toString(16), false])) as { timestamp: string }).timestamp);

function pct(xs: number[], p: number): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

const startedAt = new Date().toISOString();
const file = `evidence/lag-${startedAt.replace(/[:.]/g, "-")}.json`;
mkdirSync("evidence", { recursive: true });
const samples: Sample[] = [];

function summarize() {
  const lagB = samples.map((s) => s.lagBlocks);
  const lagS = samples.map((s) => s.lagSeconds);
  // time-to-verified: for each sample's head block, the first later sample whose consolidated >= it
  const ttv: number[] = [];
  for (const s of samples) {
    const later = samples.find((x) => x.t >= s.t && x.consolidatedBlock >= s.head);
    if (later) ttv.push((later.t - s.t) / 1000);
  }
  // time-to-virtualized per sequenced batch
  const ttvirt: number[] = [];
  for (const s of samples) {
    const later = samples.find((x) => x.t >= s.t && x.virtualBatch >= s.batch);
    if (later) ttvirt.push((later.t - s.t) / 1000);
  }
  const blockTimes: number[] = [];
  for (let i = 1; i < samples.length; i++) {
    const db = samples[i].head - samples[i - 1].head;
    if (db > 0) blockTimes.push((samples[i].headTs - samples[i - 1].headTs) / db);
  }
  return {
    samples: samples.length,
    durationMin: samples.length ? (samples[samples.length - 1].t - samples[0].t) / 60000 : 0,
    avgBlockTimeSec: blockTimes.length ? blockTimes.reduce((a, b) => a + b, 0) / blockTimes.length : null,
    lagBlocks: { p50: pct(lagB, 50), p95: pct(lagB, 95), min: Math.min(...lagB), max: Math.max(...lagB) },
    lagSeconds: { p50: pct(lagS, 50), p95: pct(lagS, 95), min: Math.min(...lagS), max: Math.max(...lagS) },
    timeToVerifiedSec: { n: ttv.length, p50: pct(ttv, 50), p95: pct(ttv, 95) },
    timeToVirtualizedSec: { n: ttvirt.length, p50: pct(ttvirt, 50), p95: pct(ttvirt, 95) },
    batchesPendingVerify: samples.length ? samples[samples.length - 1].batch - samples[samples.length - 1].verifiedBatch : null,
  };
}

const end = Date.now() + minutes * 60_000;
while (Date.now() < end) {
  const t = Date.now();
  try {
    const [head, batch, virtualBatch, verifiedBatch, consolidatedBlock] = (
      await Promise.all([
        rpc("eth_blockNumber"), rpc("zkevm_batchNumber"), rpc("zkevm_virtualBatchNumber"),
        rpc("zkevm_verifiedBatchNumber"), rpc("zkevm_consolidatedBlockNumber"),
      ])
    ).map(num);
    const [headTs, consolidatedTs] = await Promise.all([blockTs(head), blockTs(consolidatedBlock)]);
    const s: Sample = {
      at: new Date(t).toISOString(), t, head, headTs, batch, virtualBatch, verifiedBatch,
      consolidatedBlock, consolidatedTs, lagBlocks: head - consolidatedBlock, lagSeconds: headTs - consolidatedTs,
    };
    samples.push(s);
    console.log(`${s.at} head=${head} verified=${consolidatedBlock} lag=${s.lagBlocks} blocks (${s.lagSeconds}s) batches seq/virt/ver=${batch}/${virtualBatch}/${verifiedBatch}`);
    writeFileSync(file, JSON.stringify({ rpc: RPC, startedAt, intervalSec, summary: summarize(), samples }, null, 2));
  } catch (e) {
    console.error(new Date().toISOString(), "sample failed:", (e as Error).message);
  }
  await new Promise((r) => setTimeout(r, Math.max(0, intervalSec * 1000 - (Date.now() - t))));
}
console.log("done", file, JSON.stringify(summarize()));
