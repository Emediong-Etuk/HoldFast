/**
 * One keeper pass:
 *  1. index escrow events (verified checkpoint + re-read above it)
 *  2. advance payment stages; queue webhooks for each change
 *  3. settle: for every Paid order whose merchant names our keeper, once its stage reaches
 *     policy.settleStage and chain time >= releaseAfter — grouped per merchant into settleMany, re-read on chain,
 *     simulated, legacy tx, passing the observed verifiedBatch
 *  4. watchtower: re-submit the identical signed authorization for relayed payments that were
 *     REORGED or DROPPED, while the order is unpaid and validBefore has not passed
 *  5. deliver due webhooks
 *  6. heartbeat (last pass time, keeper tQDAY balance)
 */
import { erc20Abi, parseSignature, type Address, type Hex } from "viem";
import { holdfastEscrowAbi } from "@aevum-kit/aevum";
import { takeSample, type ChainStatus } from "@holdfast/finality";
import { authorizationNonce, type Quote } from "@holdfast/quotes";
import {
  deliverDue,
  enqueue,
  explainRevert,
  indexPass,
  keeperAction,
  kvGet,
  kvSet,
  log,
  maxRead,
  saveSample,
  withNonce,
  updateStages,
  type Clients,
  type Config,
  type DB,
  type PostFn,
  type WebhookEvent,
} from "@holdfast/server";

export interface PassResult {
  at: number;
  head: string;
  consolidated: string;
  indexed: number;
  stageChanges: number;
  settled: Array<{ merchant: string; orderIds: string[]; txHash: string }>;
  resubmitted: Array<{ merchant: string; orderId: string; txHash: string }>;
  webhooks: { attempted: number; delivered: number; failed: number };
  errors: string[];
}

const STAGE_RANK: Record<string, number> = { PAID: 1, BATCHED: 2, VIRTUALIZED: 3, VERIFIED: 4, SETTLED: 5 };
const STAGE_EVENT: Record<string, WebhookEvent | undefined> = {
  VIRTUALIZED: "payment.virtualized",
  VERIFIED: "payment.verified",
  SETTLED: "payment.settled",
};

const evId = (...p: Array<string | number>) => p.join(":").toLowerCase();

export interface PassOptions {
  post?: PostFn;
  now?: () => number;
  /** Skip the chain sample (tests). */
  noSample?: boolean;
}

export async function runPass(c: Config, cl: Clients, db: DB, o: PassOptions = {}): Promise<PassResult> {
  const now = o.now ?? Date.now;
  const errors: string[] = [];
  const res: PassResult = { at: now(), head: "", consolidated: "", indexed: 0, stageChanges: 0, settled: [], resubmitted: [], webhooks: { attempted: 0, delivered: 0, failed: 0 }, errors };

  // 0. frontier
  const chain: ChainStatus = await cl.source.chainStatus();
  res.head = chain.head.toString();
  res.consolidated = chain.consolidatedBlock.toString();
  if (!o.noSample) {
    try {
      const last = Number(kvGet(db, "sampler.last") ?? 0);
      if (now() - last >= 10_000) {
        saveSample(db, await takeSample(cl.source, cl.rpc, now()));
        kvSet(db, "sampler.last", String(now()));
      }
    } catch (e) {
      errors.push(`sample: ${(e as Error).message}`);
    }
  }

  // 1. index
  try {
    const ix = await indexPass(db, cl.pub, c.ESCROW_ADDRESS, c.ESCROW_DEPLOY_BLOCK, chain, now());
    res.indexed = ix.changes.length;
    for (const ch of ix.changes) {
      const r = ch.row;
      const data = { merchant: r.merchant, orderId: r.orderId, payer: r.payer, amount: r.amount, paidTx: r.paidTx, paidBlock: r.paidBlock, settleTx: r.settleTx, verifiedBatch: r.verifiedBatch };
      if (ch.kind === "paid") enqueue(db, r.merchant, "payment.paid", evId("paid", r.merchant, r.orderId, r.paidTx), data, now());
      if (ch.kind === "refunded") enqueue(db, r.merchant, "payment.refunded", evId("refunded", r.merchant, r.orderId, r.refundTx ?? ""), data, now());
      if (ch.kind === "reorged") {
        enqueue(db, r.merchant, "payment.reorged", evId("reorged", r.merchant, r.orderId, ch.what, r.paidTx, now()), { ...data, what: ch.what }, now());
        keeperAction(db, "reorg.detected", { merchant: r.merchant, orderId: r.orderId, what: ch.what, tx: r.paidTx });
      }
    }
  } catch (e) {
    errors.push(`index: ${(e as Error).message}`);
  }

  // 2. stages
  try {
    const changes = await updateStages(db, cl.rpc, chain, now());
    res.stageChanges = changes.length;
    for (const ch of changes) {
      for (const [st, rank] of Object.entries(STAGE_RANK)) {
        const ev = STAGE_EVENT[st];
        if (ev && rank > (STAGE_RANK[ch.from] ?? 0) && rank <= STAGE_RANK[ch.to]) {
          const r = ch.row;
          enqueue(db, r.merchant, ev, evId(st, r.merchant, r.orderId, r.paidTx), { merchant: r.merchant, orderId: r.orderId, payer: r.payer, amount: r.amount, paidTx: r.paidTx, stage: st, settleTx: r.settleTx, verifiedBatch: r.verifiedBatch }, now());
        }
      }
    }
  } catch (e) {
    errors.push(`stages: ${(e as Error).message}`);
  }

  // 3. settle
  if (cl.keeper) {
    try {
      res.settled = await settleDue(c, cl, db, chain, now());
    } catch (e) {
      errors.push(`settle: ${(e as Error).message}`);
    }
  }

  // 4. watchtower (submits with the keeper key: anyone may submit payWithAuthorization)
  if (cl.keeper) {
    try {
      res.resubmitted = await watchtower(c, cl, db, now());
    } catch (e) {
      errors.push(`watchtower: ${(e as Error).message}`);
    }
  }

  // 5. webhooks
  try {
    res.webhooks = await deliverDue(db, o.post, now());
  } catch (e) {
    errors.push(`webhooks: ${(e as Error).message}`);
  }

  // 6. heartbeat. The balance is read for the configured keeper address even when this process holds no key;
  // null (never a made-up 0) when there is no address or the read failed.
  const keeperAddr = cl.keeper?.account.address ?? c.keeperAddress ?? null;
  let balance: string | null = null;
  if (keeperAddr) {
    try {
      balance = (await maxRead(() => cl.pub.getBalance({ address: keeperAddr }))).toString();
    } catch {
      /* stays null */
    }
  }
  kvSet(db, "keeper.heartbeat", JSON.stringify({ at: now(), head: res.head, consolidated: res.consolidated, keeper: keeperAddr, balanceWei: balance, errors: errors.length }));
  if (errors.length) log.warn({ errors }, "keeper pass had errors");
  return res;
}

/** Settle every due order for merchants whose policy names our keeper. */
export async function settleDue(c: Config, cl: Clients, db: DB, chain: ChainStatus, nowMs: number) {
  const keeper = cl.keeper!;
  const me = keeper.account.address.toLowerCase();
  const rows = db.$client
    .prepare("SELECT merchant, order_id AS orderId, paid_block AS paidBlock, release_after AS releaseAfter, stage FROM payments WHERE state = 'Paid'")
    .all() as Array<{ merchant: string; orderId: string; paidBlock: number; releaseAfter: number; stage: string }>;
  if (!rows.length) return [];
  // The contract checks releaseAfter against block.timestamp, which can run ahead of this machine's clock
  // (a chain mints at least +1 s per block). Use the later of the two so a due order is not skipped.
  let nowSec = Math.floor(nowMs / 1000);
  try {
    const head = await cl.pub.getBlock({ blockTag: "latest" });
    nowSec = Math.max(nowSec, Number(head.timestamp));
  } catch {
    /* wall clock only; the simulation below still guards a settle that is too early */
  }
  const byMerchant = new Map<string, string[]>();
  const policyCache = new Map<string, { keeper: string; settleStage: number }>();
  for (const r of rows) {
    let pol = policyCache.get(r.merchant);
    if (!pol) {
      const p = await cl.pub.readContract({ address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "policyOf", args: [r.merchant as Address] });
      pol = { keeper: p.keeper.toLowerCase(), settleStage: p.settleStage };
      policyCache.set(r.merchant, pol);
    }
    if (pol.keeper !== me) continue;
    const need = pol.settleStage === 2 ? 3 : 4; // VIRTUALIZED : VERIFIED
    // Use the live frontier, not only the cached stage, so a settle never runs ahead of finality.
    const verified = BigInt(r.paidBlock) <= chain.consolidatedBlock;
    const ok = need === 4 ? verified : verified || (STAGE_RANK[r.stage] ?? 0) >= 3;
    if (!ok || nowSec < (r.releaseAfter ?? 0)) continue;
    byMerchant.set(r.merchant, [...(byMerchant.get(r.merchant) ?? []), r.orderId]);
  }
  const out: Array<{ merchant: string; orderIds: string[]; txHash: string }> = [];
  for (const [merchant, ids] of byMerchant) {
    // Re-read on chain (another keeper or the merchant may have settled already).
    const still: Hex[] = [];
    for (const id of ids) {
      const p = await cl.pub.readContract({ address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "paymentOf", args: [merchant as Address, id as Hex] });
      if (p.state === 1 && BigInt(p.paidBlock) <= chain.consolidatedBlock) still.push(id as Hex);
    }
    for (let i = 0; i < still.length; i += 50) {
      const batch = still.slice(i, i + 50);
      const args = [merchant as Address, batch, chain.verifiedBatch ?? 0n] as const;
      try {
        await cl.pub.simulateContract({ account: keeper.account, address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "settleMany", args });
      } catch (e) {
        log.warn({ merchant, err: explainRevert(e).message }, "settle simulation failed");
        continue;
      }
      const txHash = await withNonce(cl.pub, keeper, (nonce) =>
        keeper.writeContract({ address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "settleMany", args, type: "legacy", gas: 80_000n + 45_000n * BigInt(batch.length), nonce }),
      );
      await cl.pub.waitForTransactionReceipt({ hash: txHash, timeout: 60_000 }).catch(() => null);
      keeperAction(db, "settle", { merchant, orderIds: batch, txHash, verifiedBatch: chain.verifiedBatch?.toString() });
      log.info({ merchant, n: batch.length, txHash }, "settled");
      out.push({ merchant, orderIds: batch, txHash });
    }
  }
  return out;
}

/** Re-submit identical authorizations whose payment was rolled back or never landed. */
export async function watchtower(c: Config, cl: Clients, db: DB, nowMs: number) {
  const sender = cl.keeper!;
  const nowSec = Math.floor(nowMs / 1000);
  const rows = db.$client
    .prepare(
      `SELECT merchant, order_id AS orderId, payer, amount, valid_after AS validAfter, valid_before AS validBefore, signature, quote_json AS quoteJson,
       merchant_sig AS merchantSig, tx_hash AS txHash, status, submitted_at AS submittedAt, resubmits FROM authorizations WHERE status IN ('submitted','resubmitted')`,
    )
    .all() as Array<{ merchant: string; orderId: string; payer: string; amount: string; validAfter: string; validBefore: number; signature: Hex; quoteJson: string; merchantSig: Hex; txHash: Hex | null; status: string; submittedAt: number | null; resubmits: number }>;
  const out: Array<{ merchant: string; orderId: string; txHash: string }> = [];
  for (const a of rows) {
    if (!a.txHash) continue;
    const pay = db.$client.prepare("SELECT paid_block AS b, paid_block_hash AS h, paid_tx AS tx, state FROM payments WHERE merchant=? AND order_id=?").get(a.merchant, a.orderId) as
      | { b: number; h: string; tx: string; state: string }
      | undefined;
    if (pay && pay.tx === a.txHash.toLowerCase() && pay.state !== "Reorged" && !cl.engine.firstSeen(a.txHash)) cl.engine.remember(a.txHash, BigInt(pay.b), pay.h);
    if (a.submittedAt) cl.engine.markSubmitted(a.txHash, a.submittedAt);
    const f = await cl.engine.getFinality(a.txHash);
    if (f.stage === "VERIFIED" || f.stage === "SETTLED") {
      db.$client.prepare("UPDATE authorizations SET status='final' WHERE merchant=? AND order_id=?").run(a.merchant, a.orderId);
      continue;
    }
    if (f.stage !== "REORGED" && f.stage !== "DROPPED" && !(f.reverted && f.stage !== "PENDING")) continue;

    const onchain = await cl.pub.readContract({ address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "paymentOf", args: [a.merchant as Address, a.orderId as Hex] });
    if (onchain.state !== 0) {
      // Paid by another tx (e.g. a second relayer): nothing to do.
      db.$client.prepare("UPDATE authorizations SET status='paid' WHERE merchant=? AND order_id=?").run(a.merchant, a.orderId);
      continue;
    }
    if (a.validBefore <= nowSec + 15) {
      db.$client.prepare("UPDATE authorizations SET status='expired' WHERE merchant=? AND order_id=?").run(a.merchant, a.orderId);
      keeperAction(db, "watchtower.expired", { merchant: a.merchant, orderId: a.orderId });
      continue;
    }
    const nonce = authorizationNonce(c.ESCROW_ADDRESS, a.merchant as Address, a.orderId as Hex);
    const used = await cl.pub.readContract({
      address: c.TUSD8_ADDRESS,
      abi: [{ type: "function", name: "authorizationState", stateMutability: "view", inputs: [{ type: "address" }, { type: "bytes32" }], outputs: [{ type: "bool" }] }] as const,
      functionName: "authorizationState",
      args: [a.payer as Address, nonce],
    });
    if (used) {
      // The payer cancelled the authorization inside the rollback window. Flag it and count the
      // amount against the payer's exposure for instant delivery.
      db.$client.prepare("UPDATE authorizations SET status='cancelled' WHERE merchant=? AND order_id=?").run(a.merchant, a.orderId);
      const key = `loss:${a.merchant}:${a.payer}`;
      kvSet(db, key, (BigInt(kvGet(db, key) ?? "0") + BigInt(a.amount)).toString());
      enqueue(db, a.merchant, "payment.cancelled", evId("cancelled", a.merchant, a.orderId), { merchant: a.merchant, orderId: a.orderId, payer: a.payer, amount: a.amount }, nowMs);
      keeperAction(db, "watchtower.cancelled", { merchant: a.merchant, orderId: a.orderId, payer: a.payer, amount: a.amount });
      continue;
    }
    const qj = JSON.parse(a.quoteJson) as Record<string, string>;
    const quote: Quote = {
      merchant: qj.merchant as Address,
      orderId: qj.orderId as Hex,
      amount: BigInt(qj.amount),
      payer: qj.payer as Address,
      validUntil: BigInt(qj.validUntil),
      memoHash: qj.memoHash as Hex,
    };
    const { v, r, s } = parseSignature(a.signature);
    const args = [quote, a.merchantSig, a.payer as Address, BigInt(a.validAfter), BigInt(a.validBefore), Number(v ?? 27n), r, s] as const;
    try {
      await cl.pub.simulateContract({ account: sender.account, address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "payWithAuthorization", args });
    } catch (e) {
      const err = explainRevert(e);
      // A quote that expired after the first submission cannot be re-submitted.
      db.$client.prepare("UPDATE authorizations SET last_error=? WHERE merchant=? AND order_id=?").run(err.message, a.merchant, a.orderId);
      if (err.code === "quote_expired") db.$client.prepare("UPDATE authorizations SET status='expired' WHERE merchant=? AND order_id=?").run(a.merchant, a.orderId);
      continue;
    }
    // withNonce reads the pending nonce, so the rollback that dropped the payment cannot strand this tx.
    const txHash = await withNonce(cl.pub, sender, (nonce) =>
      sender.writeContract({ address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "payWithAuthorization", args, type: "legacy", gas: 300_000n, nonce }),
    );
    db.$client
      .prepare("UPDATE authorizations SET status='resubmitted', tx_hash=?, submitted_at=?, resubmits=resubmits+1 WHERE merchant=? AND order_id=?")
      .run(txHash, nowMs, a.merchant, a.orderId);
    cl.engine.markSubmitted(txHash, nowMs);
    enqueue(db, a.merchant, "payment.resubmitted", evId("resubmitted", a.merchant, a.orderId, txHash), { merchant: a.merchant, orderId: a.orderId, payer: a.payer, amount: a.amount, previousTx: a.txHash, txHash, reason: f.stage }, nowMs);
    keeperAction(db, "watchtower.resubmit", { merchant: a.merchant, orderId: a.orderId, previousTx: a.txHash, txHash, reason: f.stage });
    log.info({ orderId: a.orderId, previous: a.txHash, txHash, reason: f.stage }, "watchtower re-submitted identical authorization");
    out.push({ merchant: a.merchant, orderId: a.orderId, txHash });
  }
  return out;
}

export { erc20Abi };
