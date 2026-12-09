/** Order view: on-chain payment + indexed stage times + live finality ladder with evidence. */
import type { Address, Hex } from "viem";
import { holdfastEscrowAbi } from "@aevum-kit/aevum";
import { etaToVerifiedSec, type Finality } from "@holdfast/finality";
import type { Config } from "./config";
import type { Clients } from "./chain";
import { getPayment } from "./indexer";
import { statsFromDb } from "./stats";
import type { DB } from "./db";

const STATES = ["None", "Paid", "Settled", "Refunded"] as const;

export async function orderView(c: Config, cl: Clients, db: DB, merchant: Address, orderId: Hex) {
  const [p, policy, auth] = await Promise.all([
    cl.pub.readContract({ address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "paymentOf", args: [merchant, orderId] }),
    cl.pub.readContract({ address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "policyOf", args: [merchant] }),
    Promise.resolve(
      db.$client.prepare("SELECT tx_hash AS txHash, status, resubmits, submitted_at AS submittedAt FROM authorizations WHERE merchant=? AND order_id=?").get(merchant.toLowerCase(), orderId.toLowerCase()) as
        | { txHash: string | null; status: string; resubmits: number; submittedAt: number | null }
        | undefined,
    ),
  ]);
  const row = getPayment(db, merchant, orderId);
  const paidTx = row?.state !== "Reorged" ? (row?.paidTx ?? auth?.txHash ?? null) : (auth?.txHash ?? row?.paidTx ?? null);
  let ladder: Finality | null = null;
  if (paidTx) {
    if (row && row.state !== "Reorged" && !cl.engine.firstSeen(paidTx)) cl.engine.remember(paidTx, BigInt(row.paidBlock), row.paidBlockHash);
    if (auth?.submittedAt && auth.txHash === paidTx) cl.engine.markSubmitted(paidTx, auth.submittedAt);
    ladder = await cl.engine.getFinality(paidTx);
  }
  const state = STATES[p.state];
  let stage = ladder?.stage ?? (p.state === 0 ? "PENDING" : "PAID");
  if (p.state === 2 && ladder?.stage === "VERIFIED") stage = "SETTLED";
  const stats = statsFromDb(db, 24 * 3600_000);
  return {
    merchant,
    orderId,
    state,
    stage,
    settledBeforeVerified: p.state === 2 && stage !== "SETTLED",
    payment: { payer: p.payer, amount: p.amount.toString(), paidAt: Number(p.paidAt), paidBlock: Number(p.paidBlock), releaseAfter: Number(p.releaseAfter) },
    policy: { keeper: policy.keeper, minHoldSeconds: policy.minHoldSeconds, settleStage: policy.settleStage, instantDeliveryMax: policy.instantDeliveryMax.toString(), maxUnsettledPerPayer: policy.maxUnsettledPerPayer.toString() },
    txs: { paid: paidTx, settle: row?.settleTx ?? null, refund: row?.refundTx ?? null },
    verifiedBatch: row?.verifiedBatch ?? null,
    settledBy: row?.settledBy ?? null,
    stageTimes: row ? (JSON.parse(row.stageTimes) as Record<string, number>) : {},
    relay: auth ? { status: auth.status, resubmits: auth.resubmits } : null,
    etaToVerifiedSec: p.state !== 0 && stage !== "VERIFIED" && stage !== "SETTLED" ? etaToVerifiedSec(Number(p.paidAt), stats) : 0,
    finality: ladder,
  };
}
