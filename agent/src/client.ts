/**
 * paidFetch: GET a resource; on 402 check the body, sign locally, retry with X-PAYMENT; on 202 honour
 * Retry-After (bounded) and poll with the same X-PAYMENT until the data is released or time runs out.
 */
import type { Address, Hex, LocalAccount } from "viem";
import { decodeBase64Json, encodeBase64Json, quoteToJson, receiveAuthTypedData, formatTusd8 } from "@holdfast/quotes";
import { AEVUM_NETWORK, HOLDFAST_SCHEME, PaymentResponseSchema, X402_VERSION, type PaymentResponse } from "@holdfast/quotes/x402";
import { check402, chooseValidBefore, type Pinned } from "./guard";

export type AgentEvent =
  | { type: "request"; url: string }
  | { type: "402"; amount: string; merchant: Address; orderId: Hex; delivery: string; policy: Record<string, unknown> }
  | { type: "refused"; reasons: string[] }
  | { type: "signed"; validBefore: string }
  | { type: "paid"; txHash: string | null; stage: string; tier: string }
  | { type: "waiting"; stage: string; etaSec: number | null; retryAfterSec: number; hold?: string }
  | { type: "delivered"; stage: string; tier: string; txHash: string | null; bytes: number }
  | { type: "rejected"; error: string }
  | { type: "error"; message: string };

export interface Budget {
  total: bigint;
  spent: bigint;
}

export interface PaidFetchOptions {
  account: LocalAccount;
  pinned: Pinned;
  budget: Budget;
  maxPerCall: bigint;
  /** Give up waiting for Settled after this long (the payment stays safe in escrow; the receipt keeps it). */
  maxWaitMs?: number;
  maxRetryAfterSec?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  onEvent?: (e: AgentEvent) => void;
}

export type PaidFetchResult =
  | { ok: true; data: unknown; payment: PaymentResponse | null }
  | { ok: false; reason: "refused" | "rejected" | "timeout" | "http"; detail: string; payment?: PaymentResponse | null };

const sleepDefault = (ms: number) => new Promise((r) => setTimeout(r, ms));

function readPaymentResponse(res: Response, expect: { merchant: Address; orderId: Hex }): PaymentResponse | null {
  const h = res.headers.get("x-payment-response");
  if (!h) return null;
  try {
    const pr = PaymentResponseSchema.parse(decodeBase64Json(h));
    if (pr.merchant.toLowerCase() !== expect.merchant.toLowerCase() || pr.orderId.toLowerCase() !== expect.orderId.toLowerCase()) return null;
    return pr;
  } catch {
    return null;
  }
}

export async function paidFetch(url: string, o: PaidFetchOptions): Promise<PaidFetchResult> {
  const f = o.fetch ?? fetch;
  const sleep = o.sleep ?? sleepDefault;
  const emit = o.onEvent ?? (() => {});
  const maxWait = o.maxWaitMs ?? 10 * 60_000;
  const maxRetry = o.maxRetryAfterSec ?? 120;
  emit({ type: "request", url });
  const first = await f(url, { headers: { "x-holdfast-payer": o.account.address } });
  if (first.status === 200) return { ok: true, data: await first.json(), payment: null };
  if (first.status !== 402) return { ok: false, reason: "http", detail: `HTTP ${first.status}` };

  const text = await first.text();
  const g = await check402(text, {
    pinned: o.pinned,
    limits: { maxPerCall: o.maxPerCall, remainingBudget: o.budget.total - o.budget.spent },
    payer: o.account.address,
    resourcePath: new URL(url).pathname,
  });
  if (!g.ok) {
    emit({ type: "refused", reasons: g.reasons });
    return { ok: false, reason: "refused", detail: g.reasons.join("; ") };
  }
  const req = g.req;
  const q = req.quote.quote;
  emit({ type: "402", amount: formatTusd8(q.amount), merchant: q.merchant, orderId: q.orderId, delivery: req.delivery, policy: { ...req.policy, instantDeliveryMax: req.policy.instantDeliveryMax.toString(), maxUnsettledPerPayer: req.policy.maxUnsettledPerPayer.toString() } });

  // Sign locally: EIP-3009 to the escrow, and the delivery message. Nothing leaves without both checks passing.
  const { validAfter, validBefore } = chooseValidBefore(req);
  const td = receiveAuthTypedData(o.pinned.chainId, o.pinned.token, {
    from: o.account.address,
    to: o.pinned.escrow,
    value: q.amount,
    validAfter,
    validBefore,
    nonce: req.authorization.message.nonce,
  });
  const signature = await o.account.signTypedData(td);
  const deliverSignature = await o.account.signMessage({ message: req.deliverMessage });
  emit({ type: "signed", validBefore: validBefore.toString() });
  const header = encodeBase64Json({
    x402Version: X402_VERSION,
    scheme: HOLDFAST_SCHEME,
    network: AEVUM_NETWORK,
    payload: {
      signedQuote: { ...req.quote, quote: quoteToJson(q) },
      authorization: { from: o.account.address, validAfter: validAfter.toString(), validBefore: validBefore.toString(), signature },
      deliverSignature,
    },
  });

  const start = Date.now();
  let counted = false;
  let last: PaymentResponse | null = null;
  for (;;) {
    const res = await f(url, { headers: { "x-payment": header, "x-holdfast-payer": o.account.address } });
    const pr = readPaymentResponse(res, { merchant: q.merchant, orderId: q.orderId });
    if (pr) last = pr;
    if (pr?.success && !counted) {
      // Count it against the budget the moment the server says the payment went out.
      o.budget.spent += q.amount;
      counted = true;
      emit({ type: "paid", txHash: pr.txHash, stage: pr.stage, tier: pr.tier });
    }
    if (res.status === 200) {
      const body = await res.text();
      const stage = pr?.stage ?? "?";
      emit({ type: "delivered", stage, tier: pr?.tier ?? "?", txHash: pr?.txHash ?? null, bytes: body.length });
      return { ok: true, data: JSON.parse(body), payment: last };
    }
    if (res.status === 202) {
      const ra = Math.min(maxRetry, Math.max(1, Number(res.headers.get("retry-after") ?? "15") || 15));
      emit({ type: "waiting", stage: pr?.stage ?? "?", etaSec: pr?.etaSec ?? null, retryAfterSec: ra, hold: pr?.hold });
      if (Date.now() - start + ra * 1000 > maxWait) return { ok: false, reason: "timeout", detail: `still ${pr?.stage ?? "waiting"}; follow ${pr?.receipt ?? "the receipt"}`, payment: last };
      await sleep(ra * 1000);
      continue;
    }
    const detail = await res.text().then((t) => {
      try {
        const j = JSON.parse(t) as { error?: string; message?: string };
        return j.error ?? j.message ?? `HTTP ${res.status}`;
      } catch {
        return `HTTP ${res.status}`;
      }
    });
    emit({ type: "rejected", error: detail });
    return { ok: false, reason: "rejected", detail, payment: last };
  }
}
