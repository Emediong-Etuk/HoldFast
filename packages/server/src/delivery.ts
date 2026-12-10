/**
 * Delivery rule. The caller proves it is the payer with an EIP-191 signature over
 * `holdfast:deliver:<merchant>:<orderId>`. Merchant policy and the payment are read from chain:
 *   deliver at Paid  when amount <= instantDeliveryMax AND unsettledByPayer(merchant, payer) (+ known losses) <= maxUnsettledPerPayer
 *   otherwise        only at Settled (and the payment's batch verified), with the current stage and an ETA.
 */
import { type Address, type Hex } from "viem";
import { holdfastEscrowAbi } from "@aevum-kit/aevum";
import { deliverMessage } from "@holdfast/quotes";
import { etaToVerifiedSec } from "@holdfast/finality";
import type { Config } from "./config";
import type { Clients } from "./chain";
import { HoldfastError } from "./errors";
import { deliveryToken } from "./demo";
import { getPayment } from "./indexer";
import { statsFromDb } from "./stats";
import { kvGet, type DB } from "./db";
import { hit } from "./ratelimit";
import { freshest, maxRead } from "./sender";

export type DeliveryDecision =
  | { deliver: true; tier: "instant" | "settled"; token: string; amount: string; payer: Address; stage: string }
  | {
      deliver: false;
      reason: "await_settled";
      /** Why it waits: the amount is over the instant cap, or this payer already has too much unsettled with the merchant. */
      why: "amount_over_instant_max" | "payer_over_unsettled_cap";
      /** One plain sentence for buyers and agents. */
      explain: string;
      unsettledByPayer: string;
      stage: string;
      etaSec: number | null;
      amount: string;
      payer: Address;
      policy: Record<string, string | number>;
    };

/** Exposure lost to cancelled-in-window authorizations, counted against the payer (set by the watchtower). */
export function knownLoss(db: DB, merchant: string, payer: string): bigint {
  return BigInt(kvGet(db, `loss:${merchant.toLowerCase()}:${payer.toLowerCase()}`) ?? "0");
}

export interface PaymentView {
  payer: Address;
  amount: bigint;
  state: number; // 0 None, 1 Paid, 2 Settled, 3 Refunded
  paidBlock: bigint;
  paidAt: bigint;
}

export function decide(
  p: PaymentView,
  policy: { instantDeliveryMax: bigint; maxUnsettledPerPayer: bigint },
  unsettledByPayer: bigint,
  loss: bigint,
  verified: boolean,
): "instant" | "settled" | "wait" {
  if (p.state === 2 && verified) return "settled";
  if (p.state === 1 || p.state === 2) {
    if (p.amount <= policy.instantDeliveryMax && unsettledByPayer + loss <= policy.maxUnsettledPerPayer) return "instant";
  }
  return "wait";
}

export async function deliver(
  c: Config,
  cl: Clients,
  db: DB,
  merchant: Address,
  orderId: Hex,
  caller: Address,
  signature: Hex,
  ipHash: string,
): Promise<DeliveryDecision> {
  if (!hit(db, `deliver:ip:${ipHash}`, 60, 60)) throw new HoldfastError("rate_limited", "Too many delivery requests. Wait a minute.", 429);
  const ok = await cl.pub.verifyMessage({ address: caller, message: deliverMessage(merchant, orderId), signature }).catch(() => false);
  if (!ok) throw new HoldfastError("bad_signature", "Sign the delivery request with the paying wallet.", 401);
  const [p, policy] = await Promise.all([
    // Aevum's RPC is a pool of nodes at different heights: one lagging node must not say "not paid".
    freshest(() => cl.pub.readContract({ address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "paymentOf", args: [merchant, orderId] }), (x) => x.state),
    cl.pub.readContract({ address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "policyOf", args: [merchant] }),
  ]);
  if (p.state === 0) throw new HoldfastError("not_paid", "This order is not paid yet.", 404, "Pay first, then come back.");
  if (p.state === 3) throw new HoldfastError("refunded", "This order was refunded.", 410);
  if (p.payer.toLowerCase() !== caller.toLowerCase()) throw new HoldfastError("not_payer", "Only the wallet that paid can collect this order.", 403);
  // The highest exposure any node reports: a stale low number must not unlock instant delivery.
  const unsettled = await maxRead(() => cl.pub.readContract({ address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "unsettledByPayer", args: [merchant, caller] }));
  const chain = await cl.source.chainStatus();
  const verified = p.paidBlock <= chain.consolidatedBlock;
  const view: PaymentView = { payer: p.payer, amount: p.amount, state: p.state, paidBlock: p.paidBlock, paidAt: p.paidAt };
  const d = decide(view, policy, unsettled, knownLoss(db, merchant, caller), verified);
  const row = getPayment(db, merchant, orderId);
  const stage = p.state === 2 && verified ? "SETTLED" : verified ? "VERIFIED" : (row?.stage ?? "PAID");
  if (d === "wait") {
    const stats = statsFromDb(db, 24 * 3600_000);
    const t = (x: bigint) => (Number(x) / 1e6).toFixed(2);
    const overAmount = p.amount > policy.instantDeliveryMax;
    return {
      deliver: false,
      reason: "await_settled",
      why: overAmount ? "amount_over_instant_max" : "payer_over_unsettled_cap",
      explain: overAmount
        ? `${t(p.amount)} tUSD8 is above the merchant's instant-delivery cap of ${t(policy.instantDeliveryMax)}, so it is delivered at Settled.`
        : `This payer already has ${t(unsettled)} tUSD8 unsettled with the merchant, over its per-payer cap of ${t(policy.maxUnsettledPerPayer)}, so delivery waits for Settled until earlier payments settle.`,
      unsettledByPayer: unsettled.toString(),
      stage,
      etaSec: etaToVerifiedSec(Number(p.paidAt), stats),
      amount: p.amount.toString(),
      payer: p.payer,
      policy: { instantDeliveryMax: policy.instantDeliveryMax.toString(), maxUnsettledPerPayer: policy.maxUnsettledPerPayer.toString(), settleStage: policy.settleStage },
    };
  }
  return { deliver: true, tier: d, token: deliveryToken(c.WEBHOOK_SIGNING_SALT + ":deliver", merchant, orderId, caller), amount: p.amount.toString(), payer: p.payer, stage };
}
