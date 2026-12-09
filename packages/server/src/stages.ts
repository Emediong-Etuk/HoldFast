/**
 * Moves indexed payments along the ladder from the chain's finality frontier, records the time each
 * stage was first observed, and returns stage changes (for webhooks). Data must confirm a stage
 * before it is recorded; stages never move backwards except to REORGED (set by the indexer).
 */
import { toQuantity, hexToBig, type ChainStatus, type RpcClient } from "@holdfast/finality";
import type { DB } from "./db";
import type { PaymentRow } from "./indexer";

const RANK: Record<string, number> = { PAID: 1, BATCHED: 2, VIRTUALIZED: 3, VERIFIED: 4, SETTLED: 5 };

export interface StageChange {
  row: PaymentRow;
  from: string;
  to: string;
}

/** Batch number of a block (cached in stage_times.batch; a block's batch never changes unless reorged). */
async function batchOf(rpc: RpcClient, block: number): Promise<bigint | null> {
  try {
    return hexToBig(await rpc.request("zkevm_batchNumberByBlockNumber", [toQuantity(block)]));
  } catch {
    return null;
  }
}

export function stageFor(row: PaymentRow, chain: ChainStatus, batch: bigint | null): string {
  const block = BigInt(row.paidBlock);
  const verified = block <= chain.consolidatedBlock;
  let s = "PAID";
  if (verified) s = "VERIFIED";
  else if (batch !== null && chain.virtualBatch !== null && batch <= chain.virtualBatch) s = "VIRTUALIZED";
  else if (batch !== null) s = "BATCHED";
  // SETTLED only once the payment's own batch is verified AND the Settled event exists. An early
  // on-chain settle (24 h public window) before verification stays shown at its true finality stage.
  if (row.state === "Settled" && verified) s = "SETTLED";
  return s;
}

export async function updateStages(db: DB, rpc: RpcClient, chain: ChainStatus, now = Date.now()): Promise<StageChange[]> {
  const rows = db.$client
    .prepare(
      `SELECT merchant, order_id AS orderId, payer, amount, memo_hash AS memoHash, release_after AS releaseAfter, paid_tx AS paidTx, paid_block AS paidBlock,
       paid_block_hash AS paidBlockHash, paid_at AS paidAt, state, stage, stage_times AS stageTimes, settle_tx AS settleTx, settle_block AS settleBlock,
       verified_batch AS verifiedBatch, settled_by AS settledBy, refund_tx AS refundTx, updated_at AS updatedAt
       FROM payments WHERE state IN ('Paid','Settled') AND stage != 'SETTLED'`,
    )
    .all() as PaymentRow[];
  const changes: StageChange[] = [];
  for (const r of rows) {
    const times = JSON.parse(r.stageTimes || "{}") as Record<string, number | string>;
    let batch: bigint | null = times.batch !== undefined ? BigInt(times.batch as string) : null;
    if (batch === null && chain.batch !== null) {
      batch = await batchOf(rpc, r.paidBlock);
      if (batch !== null) times.batch = batch.toString();
    }
    const next = stageFor(r, chain, batch);
    if ((RANK[next] ?? 0) <= (RANK[r.stage] ?? 0)) {
      if (times.batch !== undefined && r.stageTimes !== JSON.stringify(times)) {
        db.$client.prepare("UPDATE payments SET stage_times=? WHERE merchant=? AND order_id=?").run(JSON.stringify(times), r.merchant, r.orderId);
      }
      continue;
    }
    // Record every stage passed through (a jump PAID -> VERIFIED stamps the intermediate ones too).
    for (const [st, rank] of Object.entries(RANK)) {
      if (rank > (RANK[r.stage] ?? 0) && rank <= RANK[next] && times[st] === undefined) times[st] = now;
    }
    db.$client
      .prepare("UPDATE payments SET stage=?, stage_times=?, updated_at=? WHERE merchant=? AND order_id=?")
      .run(next, JSON.stringify(times), now, r.merchant, r.orderId);
    changes.push({ row: { ...r, stage: next, stageTimes: JSON.stringify(times) }, from: r.stage, to: next });
  }
  return changes;
}

/** Time-to-stage percentiles from tracked payments (ms from PAID to stage). */
export function paymentStageStats(db: DB, sinceMs: number) {
  const rows = db.$client.prepare("SELECT stage_times AS t FROM payments WHERE paid_at * 1000 >= ?").all(sinceMs) as Array<{ t: string }>;
  const acc: Record<string, number[]> = { BATCHED: [], VIRTUALIZED: [], VERIFIED: [], SETTLED: [] };
  for (const r of rows) {
    const t = JSON.parse(r.t) as Record<string, number>;
    if (!t.PAID) continue;
    for (const k of Object.keys(acc)) if (typeof t[k] === "number") acc[k].push((t[k] - t.PAID) / 1000);
  }
  const pct = (xs: number[]) => {
    if (!xs.length) return { n: 0, p50: null as number | null, p95: null as number | null };
    const s = [...xs].sort((a, b) => a - b);
    return { n: s.length, p50: s[Math.floor(0.5 * s.length)], p95: s[Math.min(s.length - 1, Math.floor(0.95 * s.length))] };
  };
  return Object.fromEntries(Object.entries(acc).map(([k, v]) => [k, pct(v)]));
}
