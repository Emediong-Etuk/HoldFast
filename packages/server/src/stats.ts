/** Live finality numbers and windowed statistics (served by /api/finality/*). */
import { computeStats, takeSample, type ChainSample, type FinalityStats } from "@holdfast/finality";
import type { DB } from "./db";
import type { Clients } from "./chain";

export function saveSample(db: DB, s: ChainSample) {
  db.$client
    .prepare(
      "INSERT OR REPLACE INTO finality_samples(t, head, batch, virtual_batch, verified_batch, consolidated_block, head_ts, consolidated_ts) VALUES(?,?,?,?,?,?,?,?)",
    )
    .run(s.t, s.head, s.batch, s.virtualBatch, s.verifiedBatch, s.consolidatedBlock, s.headTs, s.consolidatedTs);
  db.$client.prepare("DELETE FROM finality_samples WHERE t < ?").run(s.t - 8 * 86400_000);
}

export function loadSamples(db: DB, sinceMs: number): ChainSample[] {
  return db.$client
    .prepare(
      "SELECT t, head, batch, virtual_batch AS virtualBatch, verified_batch AS verifiedBatch, consolidated_block AS consolidatedBlock, head_ts AS headTs, consolidated_ts AS consolidatedTs FROM finality_samples WHERE t >= ? ORDER BY t",
    )
    .all(sinceMs) as ChainSample[];
}

export function statsFromDb(db: DB, windowMs: number, now = Date.now()): FinalityStats {
  return computeStats(loadSamples(db, now - windowMs - 6 * 3600_000), windowMs, now);
}

let nowCache: { at: number; value: ChainSample & { lagBlocks: number; lagSeconds: number; source: string; headAgeSec: number; halted: boolean } } | null = null;

/** Live frontier, cached for 2 s so a burst of page loads costs one RPC batch. */
/** Seconds without a new block before the chain counts as halted (blocks normally come every 1–3 s). */
export const HALT_AFTER_SEC = 60;

export async function finalityNow(cl: Clients, db?: DB, now = Date.now()) {
  if (nowCache && now - nowCache.at < 2000) return nowCache.value;
  const s = await takeSample(cl.source, cl.rpc, now);
  // A real chain that has stopped producing blocks (Aevum's sequencer halted for minutes on 2026-12-10). Not on the
  // local simulator, whose anvil mines only when a transaction arrives. Block timestamps can run ahead of this clock.
  const headAgeSec = Math.max(0, Math.floor(now / 1000) - s.headTs);
  const halted = cl.source.name !== "sim" && headAgeSec > HALT_AFTER_SEC;
  const value = { ...s, lagBlocks: s.head - s.consolidatedBlock, lagSeconds: s.headTs - s.consolidatedTs, source: cl.source.name, headAgeSec, halted };
  nowCache = { at: now, value };
  if (db) {
    const last = db.$client.prepare("SELECT MAX(t) AS t FROM finality_samples").get() as { t: number | null };
    if (!last.t || now - last.t >= 10_000) saveSample(db, s);
  }
  return value;
}

/** validBefore must leave room for the watchtower: at least p95 time-to-verified + margin. */
export function minAuthWindowSec(db: DB, marginSec: number, now = Date.now()): number {
  const st = statsFromDb(db, 24 * 3600_000, now);
  const p95 = st.timeToVerifiedSec.p95 ?? st.lagSeconds.p95 ?? 2 * 3600;
  return Math.ceil(p95 + marginSec);
}
