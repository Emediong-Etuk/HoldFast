/**
 * Escrow indexer. The rule: only logs at or below the verified (consolidated) block are trusted.
 * The checkpoint sits at the last consolidated block; everything above it is re-read with chunked
 * getLogs on every pass, so a rolled-back Paid / Settled / Refunded simply disappears from our view.
 */
import { parseEventLogs, type Address, type Hex, type PublicClient, type Transport, type Chain } from "viem";
import { getAllLogsChunked, holdfastEscrowAbi } from "@aevum-kit/aevum";
import type { ChainStatus } from "@holdfast/finality";
import { kvGet, kvSet, type DB } from "./db";

export interface PaymentRow {
  merchant: string;
  orderId: string;
  payer: string;
  amount: string;
  memoHash: string | null;
  releaseAfter: number | null;
  paidTx: string;
  paidBlock: number;
  paidBlockHash: string;
  paidAt: number | null;
  state: "Paid" | "Settled" | "Refunded" | "Reorged";
  stage: string;
  stageTimes: string;
  settleTx: string | null;
  settleBlock: number | null;
  verifiedBatch: string | null;
  settledBy: string | null;
  refundTx: string | null;
  updatedAt: number;
}

export type IndexChange =
  | { kind: "paid"; row: PaymentRow }
  | { kind: "settled"; row: PaymentRow }
  | { kind: "refunded"; row: PaymentRow }
  | { kind: "reorged"; row: PaymentRow; what: "paid" | "settled" | "refunded" };

const COLS = `merchant, order_id AS orderId, payer, amount, memo_hash AS memoHash, release_after AS releaseAfter, paid_tx AS paidTx,
  paid_block AS paidBlock, paid_block_hash AS paidBlockHash, paid_at AS paidAt, state, stage, stage_times AS stageTimes, settle_tx AS settleTx,
  settle_block AS settleBlock, verified_batch AS verifiedBatch, settled_by AS settledBy, refund_tx AS refundTx, updated_at AS updatedAt`;

export function getPayment(db: DB, merchant: string, orderId: string): PaymentRow | undefined {
  return db.$client.prepare(`SELECT ${COLS} FROM payments WHERE merchant = ? AND order_id = ?`).get(merchant.toLowerCase(), orderId.toLowerCase()) as
    | PaymentRow
    | undefined;
}

export function listPayments(db: DB, where: { merchant?: string; payer?: string; state?: string; limit?: number } = {}): PaymentRow[] {
  const conds: string[] = [];
  const args: unknown[] = [];
  if (where.merchant) {
    conds.push("merchant = ?");
    args.push(where.merchant.toLowerCase());
  }
  if (where.payer) {
    conds.push("payer = ?");
    args.push(where.payer.toLowerCase());
  }
  if (where.state) {
    conds.push("state = ?");
    args.push(where.state);
  }
  const sql = `SELECT ${COLS} FROM payments ${conds.length ? "WHERE " + conds.join(" AND ") : ""} ORDER BY paid_block DESC LIMIT ${Math.min(where.limit ?? 200, 1000)}`;
  return db.$client.prepare(sql).all(...args) as PaymentRow[];
}

/** Exact counts over every indexed payment, by state: a list capped for display must not stand in for a total. */
export function paymentCounts(db: DB): { total: number; paid: number; settled: number; refunded: number; reorged: number } {
  const rows = db.$client.prepare(`SELECT state, COUNT(*) AS n FROM payments GROUP BY state`).all() as Array<{ state: string; n: number }>;
  const by = Object.fromEntries(rows.map((r) => [r.state, Number(r.n)]));
  return { total: rows.reduce((s, r) => s + Number(r.n), 0), paid: by.Paid ?? 0, settled: by.Settled ?? 0, refunded: by.Refunded ?? 0, reorged: by.Reorged ?? 0 };
}

/** Sum of a merchant's payments the escrow has released to it (Settled events), with the count. Amounts are summed as bigint. */
export function settledTotal(db: DB, merchant: string): { amount: bigint; count: number } {
  const rows = db.$client.prepare(`SELECT amount FROM payments WHERE merchant = ? AND state = 'Settled'`).all(merchant.toLowerCase()) as Array<{ amount: string }>;
  return { amount: rows.reduce((s, r) => s + BigInt(r.amount), 0n), count: rows.length };
}

export function checkpoint(db: DB, deployBlock: bigint): bigint {
  const v = kvGet(db, "indexer.checkpoint");
  return v ? BigInt(v) : deployBlock - 1n;
}

/** One indexer pass. Returns what changed (for webhooks / logs). */
export async function indexPass(
  db: DB,
  pub: PublicClient<Transport, Chain>,
  escrow: Address,
  deployBlock: bigint,
  chain: ChainStatus,
  now = Date.now(),
): Promise<{ changes: IndexChange[]; from: bigint; to: bigint; checkpoint: bigint }> {
  const cp = checkpoint(db, deployBlock);
  const head = chain.head;
  const cons = chain.consolidatedBlock < head ? chain.consolidatedBlock : head;
  const changes: IndexChange[] = [];
  if (head <= cp) return { changes, from: cp + 1n, to: head, checkpoint: cp };

  const raw = await getAllLogsChunked(pub as unknown as PublicClient, { address: escrow, fromBlock: cp + 1n, toBlock: head });
  const logs = parseEventLogs({ abi: holdfastEscrowAbi, logs: raw }).sort((a, b) =>
    a.blockNumber === b.blockNumber ? (a.logIndex ?? 0) - (b.logIndex ?? 0) : Number((a.blockNumber ?? 0n) - (b.blockNumber ?? 0n)),
  );

  // Block timestamps for new Paid events (one call per distinct block).
  const tsCache = new Map<bigint, number>();
  const ts = async (b: bigint) => {
    if (!tsCache.has(b)) tsCache.set(b, Number((await pub.getBlock({ blockNumber: b })).timestamp));
    return tsCache.get(b)!;
  };

  const k = (m: string, o: string) => `${m.toLowerCase()}:${o.toLowerCase()}`;
  const paidSeen = new Map<string, string>(); // key -> tx
  const closedSeen = new Set<string>();
  for (const l of logs) {
    if (l.eventName === "Paid") paidSeen.set(k(l.args.merchant, l.args.orderId), l.transactionHash!.toLowerCase());
    if (l.eventName === "Settled" || l.eventName === "Refunded") closedSeen.add(k(l.args.merchant, l.args.orderId));
  }


  // 1. Soft rows that vanished from the canonical chain -> rolled back.
  const soft = db.$client.prepare(`SELECT ${COLS} FROM payments WHERE paid_block > ? AND state != 'Reorged'`).all(Number(cp)) as PaymentRow[];
  for (const r of soft) {
    if (!paidSeen.has(k(r.merchant, r.orderId))) {
      db.$client.prepare("UPDATE payments SET state='Reorged', stage='REORGED', updated_at=? WHERE merchant=? AND order_id=?").run(now, r.merchant, r.orderId);
      changes.push({ kind: "reorged", row: { ...r, state: "Reorged", stage: "REORGED" }, what: "paid" });
    }
  }
  const softClosed = db.$client
    .prepare(`SELECT ${COLS} FROM payments WHERE settle_block > ? AND state IN ('Settled','Refunded')`)
    .all(Number(cp)) as PaymentRow[];
  for (const r of softClosed) {
    if (!closedSeen.has(k(r.merchant, r.orderId))) {
      db.$client
        .prepare("UPDATE payments SET state='Paid', settle_tx=NULL, settle_block=NULL, verified_batch=NULL, settled_by=NULL, refund_tx=NULL, updated_at=? WHERE merchant=? AND order_id=?")
        .run(now, r.merchant, r.orderId);
      changes.push({ kind: "reorged", row: r, what: r.state === "Settled" ? "settled" : "refunded" });
    }
  }

  // 2. Apply events in order.
  for (const l of logs) {
    if (l.eventName === "Paid") {
      const a = l.args;
      const m = a.merchant.toLowerCase();
      const o = a.orderId.toLowerCase();
      const existing = getPayment(db, m, o);
      const txh = l.transactionHash!.toLowerCase();
      if (existing && existing.paidTx === txh && existing.state !== "Reorged" && existing.paidBlockHash === l.blockHash!.toLowerCase()) continue;
      const paidAt = await ts(l.blockNumber!);
      const stageTimes = JSON.stringify({ PAID: paidAt * 1000 });
      db.$client
        .prepare(
          `INSERT INTO payments(merchant, order_id, payer, amount, memo_hash, release_after, paid_tx, paid_block, paid_block_hash, paid_at, state, stage, stage_times, updated_at)
           VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Paid', 'PAID', ?, ?)
           ON CONFLICT(merchant, order_id) DO UPDATE SET payer=excluded.payer, amount=excluded.amount, memo_hash=excluded.memo_hash,
             release_after=excluded.release_after, paid_tx=excluded.paid_tx, paid_block=excluded.paid_block, paid_block_hash=excluded.paid_block_hash,
             paid_at=excluded.paid_at, state='Paid', stage='PAID', stage_times=excluded.stage_times, settle_tx=NULL, settle_block=NULL,
             verified_batch=NULL, settled_by=NULL, refund_tx=NULL, updated_at=excluded.updated_at`,
        )
        .run(m, o, a.payer.toLowerCase(), a.amount.toString(), a.memoHash, Number(a.releaseAfter), txh, Number(l.blockNumber), l.blockHash!.toLowerCase(), paidAt, stageTimes, now);
      changes.push({ kind: "paid", row: getPayment(db, m, o)! });
    } else if (l.eventName === "Settled" || l.eventName === "Refunded") {
      const a = l.args;
      const m = a.merchant.toLowerCase();
      const o = a.orderId.toLowerCase();
      const existing = getPayment(db, m, o);
      const txh = l.transactionHash!.toLowerCase();
      if (!existing) continue; // Paid below an earlier checkpoint in a DB we lost: rebuilt on a full rescan
      if (existing.settleTx === txh || existing.refundTx === txh) continue;
      if (l.eventName === "Settled") {
        const s = l.args as { verifiedBatch: bigint; by: Address };
        db.$client
          .prepare("UPDATE payments SET state='Settled', settle_tx=?, settle_block=?, verified_batch=?, settled_by=?, updated_at=? WHERE merchant=? AND order_id=?")
          .run(txh, Number(l.blockNumber), s.verifiedBatch.toString(), s.by.toLowerCase(), now, m, o);
        changes.push({ kind: "settled", row: getPayment(db, m, o)! });
      } else {
        db.$client.prepare("UPDATE payments SET state='Refunded', refund_tx=?, settle_block=?, updated_at=? WHERE merchant=? AND order_id=?").run(txh, Number(l.blockNumber), now, m, o);
        changes.push({ kind: "refunded", row: getPayment(db, m, o)! });
      }
    }
  }

  // 3. Everything at or below the consolidated block is final: move the checkpoint there.
  const newCp = cons > cp ? cons : cp;
  kvSet(db, "indexer.checkpoint", newCp.toString());
  kvSet(db, "indexer.lastPass", JSON.stringify({ at: now, from: (cp + 1n).toString(), to: head.toString(), logs: logs.length }));
  return { changes, from: cp + 1n, to: head, checkpoint: newCp };
}

export type { Hex };
