import { hexToBig, toQuantity, type RpcClient } from "./rpc";
import type { FinalitySource } from "./types";

/** One observation of the finality frontier. Times in ms (t) and block seconds (headTs, consolidatedTs). */
export interface ChainSample {
  t: number;
  head: number;
  batch: number | null;
  virtualBatch: number | null;
  verifiedBatch: number | null;
  consolidatedBlock: number;
  headTs: number;
  consolidatedTs: number;
}

export interface Percentiles {
  n: number;
  p50: number | null;
  p95: number | null;
}

export interface FinalityStats {
  windowMs: number;
  samples: number;
  latest: (ChainSample & { lagBlocks: number; lagSeconds: number }) | null;
  lagBlocks: Percentiles;
  lagSeconds: Percentiles;
  /** Seconds from a block being produced until the verified frontier covered it. */
  timeToVerifiedSec: Percentiles;
  /** Seconds from a batch being sequenced until it was virtualized. */
  timeToVirtualizedSec: Percentiles;
  avgBlockTimeSec: number | null;
}

export function percentiles(xs: number[]): Percentiles {
  if (xs.length === 0) return { n: 0, p50: null, p95: null };
  const s = [...xs].sort((a, b) => a - b);
  const at = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, p50: at(0.5), p95: at(0.95) };
}

/** Pure stats over samples (sorted by t). Used by the keeper, the API and measure-lag. */
export function computeStats(all: ChainSample[], windowMs: number, now = Date.now()): FinalityStats {
  const samples = all.filter((s) => s.t >= now - windowMs).sort((a, b) => a.t - b.t);
  const lagB = samples.map((s) => s.head - s.consolidatedBlock);
  const lagS = samples.map((s) => s.headTs - s.consolidatedTs);
  const ttv: number[] = [];
  const ttvirt: number[] = [];
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    for (let j = i; j < samples.length; j++) {
      if (samples[j].consolidatedBlock >= s.head) {
        // block s.head was produced at s.headTs (seconds); covered no later than samples[j].t
        ttv.push(Math.max(0, samples[j].t / 1000 - s.headTs));
        break;
      }
    }
    if (s.batch !== null) {
      for (let j = i; j < samples.length; j++) {
        const vb = samples[j].virtualBatch;
        if (vb !== null && vb >= s.batch) {
          ttvirt.push((samples[j].t - s.t) / 1000);
          break;
        }
      }
    }
  }
  const bt: number[] = [];
  for (let i = 1; i < samples.length; i++) {
    const db = samples[i].head - samples[i - 1].head;
    if (db > 0) bt.push((samples[i].headTs - samples[i - 1].headTs) / db);
  }
  const last = samples[samples.length - 1];
  return {
    windowMs,
    samples: samples.length,
    latest: last ? { ...last, lagBlocks: last.head - last.consolidatedBlock, lagSeconds: last.headTs - last.consolidatedTs } : null,
    lagBlocks: percentiles(lagB),
    lagSeconds: percentiles(lagS),
    timeToVerifiedSec: percentiles(ttv),
    timeToVirtualizedSec: percentiles(ttvirt),
    avgBlockTimeSec: bt.length ? bt.reduce((a, b) => a + b, 0) / bt.length : null,
  };
}

/** Takes one sample: frontier + timestamps of head and consolidated blocks. */
export async function takeSample(source: FinalitySource, rpc: RpcClient, now = Date.now()): Promise<ChainSample> {
  const c = await source.chainStatus();
  const [h, v] = (await rpc.batch([
    { method: "eth_getBlockByNumber", params: [toQuantity(c.head), false] },
    { method: "eth_getBlockByNumber", params: [toQuantity(c.consolidatedBlock), false] },
  ])) as Array<{ timestamp: string } | null>;
  const headTs = hexToBig(h?.timestamp);
  const consolidatedTs = hexToBig(v?.timestamp);
  if (headTs === null || consolidatedTs === null) throw new Error("missing block timestamps");
  return {
    t: now,
    head: Number(c.head),
    batch: c.batch === null ? null : Number(c.batch),
    virtualBatch: c.virtualBatch === null ? null : Number(c.virtualBatch),
    verifiedBatch: c.verifiedBatch === null ? null : Number(c.verifiedBatch),
    consolidatedBlock: Number(c.consolidatedBlock),
    headTs: Number(headTs),
    consolidatedTs: Number(consolidatedTs),
  };
}

/**
 * Expected seconds until a block produced at `blockTs` is verified, from live stats.
 * Returns null when there is not enough data. Never negative.
 */
export function etaToVerifiedSec(blockTs: number, stats: FinalityStats, nowSec = Date.now() / 1000): number | null {
  const p = stats.timeToVerifiedSec.p50 ?? stats.lagSeconds.p50;
  if (p === null) return null;
  return Math.max(0, Math.round(p - (nowSec - blockTs)));
}
