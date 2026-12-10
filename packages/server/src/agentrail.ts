/**
 * Server side of the agent rail (x402-like, scheme "holdfast-exact").
 * See packages/quotes/src/x402.ts for the wire format.
 */
import type { Address, Hex } from "viem";
import { holdfastEscrowAbi } from "@aevum-kit/aevum";
import { authorizationNonce, decodeBase64Json, deliverMessage, encodeBase64Json, memoHashOf, quoteToJson, tusd8Domain } from "@holdfast/quotes";
import { AEVUM_NETWORK, HOLDFAST_SCHEME, PaymentPayloadSchema, X402_VERSION, type PaymentRequired, type PaymentResponse } from "@holdfast/quotes/x402";
import type { Config } from "./config";
import type { Clients } from "./chain";
import type { DB } from "./db";
import { HoldfastError } from "./errors";
import { productById, signDemoQuote, type Product } from "./demo";
import { minAuthWindowSec } from "./stats";
import { relayPay } from "./relayer";
import { deliver } from "./delivery";
import { getPayment } from "./indexer";
import { freshest } from "./sender";
import { goodFor } from "./goods";
import { hit } from "./ratelimit";

export const AGENT_TOPICS: Record<string, { product: Product["id"]; mimeType: string; description: string }> = {
  pulse: { product: "pulse", mimeType: "application/json", description: "Aevum chain pulse: soft-zone lag, batches, tUSD8 volume, gas. Delivered at Paid (small amount)." },
  dataset: { product: "dataset", mimeType: "application/json", description: "Every finality sample from the last 7 days as CSV. Delivered only at Settled." },
};

function topicOf(topic: string) {
  const t = AGENT_TOPICS[topic];
  if (!t) throw new HoldfastError("unknown_topic", `No topic "${topic.slice(0, 40)}". Topics: ${Object.keys(AGENT_TOPICS).join(", ")}.`, 404);
  return { ...t, p: productById(t.product)! };
}

export async function paymentRequired(c: Config, cl: Clients, db: DB, topic: string, resource: string, payer?: Address, error?: string): Promise<PaymentRequired> {
  const t = topicOf(topic);
  const sq = await signDemoQuote(c, t.p, payer, 900);
  const policy = await cl.pub.readContract({ address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "policyOf", args: [sq.quote.merchant] });
  const minValid = minAuthWindowSec(db, c.AUTH_WINDOW_MARGIN_SEC);
  return {
    x402Version: X402_VERSION,
    ...(error ? { error } : {}),
    accepts: [
      {
        scheme: HOLDFAST_SCHEME,
        network: AEVUM_NETWORK,
        chainId: c.CHAIN_ID,
        asset: c.TUSD8_ADDRESS,
        payTo: c.ESCROW_ADDRESS,
        maxAmountRequired: t.p.price,
        resource,
        description: t.description,
        mimeType: t.mimeType,
        maxTimeoutSeconds: 900,
        quote: { ...sq, quote: sq.quote, memo: sq.memo! },
        authorization: {
          primaryType: "ReceiveWithAuthorization",
          domain: tusd8Domain(c.CHAIN_ID, c.TUSD8_ADDRESS),
          message: { to: c.ESCROW_ADDRESS, value: t.p.price, nonce: authorizationNonce(c.ESCROW_ADDRESS, sq.quote.merchant, sq.quote.orderId) },
          minValidForSeconds: minValid,
          maxValidForSeconds: c.MAX_AUTH_WINDOW_SEC,
        },
        deliverMessage: deliverMessage(sq.quote.merchant, sq.quote.orderId),
        policy: { ...policy, settleStage: Number(policy.settleStage), minHoldSeconds: Number(policy.minHoldSeconds) },
        delivery: t.p.delivery,
      },
    ],
  };
}

/** JSON-safe form of a PaymentRequired (bigints as strings). */
export function paymentRequiredJson(p: PaymentRequired) {
  return JSON.parse(JSON.stringify({ ...p, accepts: p.accepts.map((a) => ({ ...a, quote: { ...a.quote, quote: quoteToJson(a.quote.quote) } })) }, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}

export type PaidResult =
  | { status: 200; response: PaymentResponse; data: unknown }
  | { status: 202; response: PaymentResponse; retryAfterSec: number };

/** Handle a request that carries X-PAYMENT. Throws HoldfastError for a payment the caller must fix. */
export async function handlePayment(c: Config, cl: Clients, db: DB, topic: string, header: string, ipHash: string, opts: { receiptWaitMs?: number } = {}): Promise<PaidResult> {
  const t = topicOf(topic);
  let raw: unknown;
  try {
    raw = decodeBase64Json(header);
  } catch {
    throw new HoldfastError("bad_payment_header", "X-PAYMENT is not base64url JSON.", 400);
  }
  const parsed = PaymentPayloadSchema.safeParse(raw);
  if (!parsed.success) throw new HoldfastError("bad_payment_payload", `X-PAYMENT is malformed: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`, 400);
  const pp = parsed.data.payload;
  const sq = pp.signedQuote;
  const q = sq.quote;
  // The payment must be for THIS resource, from the demo merchant, with an untampered memo.
  if (!c.demoMerchantAddress || q.merchant.toLowerCase() !== c.demoMerchantAddress.toLowerCase()) throw new HoldfastError("wrong_merchant", "This payment is for a different merchant.", 400);
  if (sq.memo.item !== t.product || memoHashOf(sq.memo) !== q.memoHash) throw new HoldfastError("wrong_resource", `This payment is not for "${topic}".`, 400);
  if (q.amount !== t.p.price) throw new HoldfastError("wrong_amount", "The paid amount does not match the price of this resource.", 400);
  const payer = pp.authorization.from;
  const receipt = `${c.PUBLIC_BASE_URL ?? ""}/receipt/${q.merchant}/${q.orderId}`;
  const base = { network: AEVUM_NETWORK, merchant: q.merchant, orderId: q.orderId, payer, receipt } as const;

  // The indexer may not have caught up yet; the relayer's own record of the authorization has the hash.
  const relayed = () =>
    (db.$client.prepare("SELECT tx_hash AS h FROM authorizations WHERE merchant=? AND order_id=?").get(q.merchant.toLowerCase(), q.orderId.toLowerCase()) as { h: Hex | null } | undefined)?.h ?? null;
  let txHash: Hex | null = (getPayment(db, q.merchant, q.orderId)?.paidTx as Hex | undefined) ?? relayed();
  // Aevum's RPC is a pool of nodes at different heights: take the most advanced answer (no wait on a first, unpaid call).
  let p = await freshest(() => cl.pub.readContract({ address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "paymentOf", args: [q.merchant, q.orderId] }), (x) => x.state, 3, 1);
  if (p.state === 0) {
    try {
      txHash = (await relayPay(c, cl, db, sq, pp.authorization, { ipHash })).txHash;
    } catch (e) {
      if (!(e instanceof HoldfastError && e.code === "in_flight")) throw e;
      txHash = relayed();
    }
    if (txHash) {
      await cl.pub.waitForTransactionReceipt({ hash: txHash, timeout: opts.receiptWaitMs ?? 12_000, pollingInterval: 500 }).catch(() => null);
      p = await freshest(() => cl.pub.readContract({ address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "paymentOf", args: [q.merchant, q.orderId] }), (x) => x.state);
    }
    if (p.state === 0) return { status: 202, retryAfterSec: 3, response: { success: true, txHash, stage: "SUBMITTED", tier: "pending", etaSec: null, ...base } };
  } else if (!hit(db, `agent:poll:${ipHash}`, 60, 60)) {
    throw new HoldfastError("rate_limited", "Polling too fast. Honour Retry-After.", 429);
  }

  const d = await deliver(c, cl, db, q.merchant, q.orderId, payer, pp.deliverSignature, ipHash);
  if (!d.deliver) {
    const retry = Math.min(600, Math.max(15, Math.round((d.etaSec ?? 60) / 4)));
    return { status: 202, retryAfterSec: retry, response: { success: true, txHash, stage: d.stage, tier: "pending", etaSec: d.etaSec, hold: d.explain, ...base } };
  }
  const data = await goodFor(c, cl, db, t.product, d.token, payer);
  return { status: 200, data, response: { success: true, txHash, stage: d.stage, tier: d.tier, etaSec: 0, ...base } };
}

const jsonResponse = (data: unknown, status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v)), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });

/**
 * The whole GET /api/agent/data/[topic] exchange as a plain Request → Response function
 * (the Next route and the tests call the same code). Errors other than a rejected payment are thrown.
 */
export async function agentDataResponse(x: { c: Config; cl: Clients; db: DB; ipHash: string }, topic: string, req: Request): Promise<Response> {
  const resource = new URL(req.url).pathname;
  const ph = req.headers.get("x-holdfast-payer");
  const payer = ph && /^0x[0-9a-fA-F]{40}$/.test(ph) ? (ph as Address) : undefined;
  const required = async (error?: string) => jsonResponse(paymentRequiredJson(await paymentRequired(x.c, x.cl, x.db, topic, resource, payer, error)), 402);
  const header = req.headers.get("x-payment");
  if (!header) {
    topicOf(topic);
    if (!hit(x.db, `agent:quote:${x.ipHash}`, 60, 30)) throw new HoldfastError("rate_limited", "Too many quote requests. Wait a minute.", 429);
    return required();
  }
  try {
    const r = await handlePayment(x.c, x.cl, x.db, topic, header, x.ipHash);
    const headers: Record<string, string> = { "x-payment-response": encodeBase64Json(r.response), "access-control-expose-headers": "x-payment-response, retry-after" };
    if (r.status === 202) return jsonResponse({ status: "paid_awaiting_settlement", ...r.response }, 202, { ...headers, "retry-after": String(r.retryAfterSec) });
    return jsonResponse(r.data, 200, headers);
  } catch (e) {
    // A payment the caller must fix gets the x402 answer: 402 with fresh requirements and the reason.
    if (e instanceof HoldfastError && e.status >= 400 && e.status < 429 && !["unknown_topic", "not_payer", "bad_signature"].includes(e.code)) return required(`${e.code}: ${e.message}`);
    throw e;
  }
}
