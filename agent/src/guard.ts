/**
 * The agent's defence: a 402 body is attacker-controlled. Before signing anything the agent checks every
 * field against values it pinned itself (chain, token, escrow, its own budget), and recomputes everything
 * that can be recomputed (nonce, memo hash, deliver message, merchant signature). One failed check = refuse.
 */
import { recoverTypedDataAddress, type Address } from "viem";
import { authorizationNonce, deliverMessage, memoHashOf, quoteTypedData, tusd8Domain, ZERO_ADDRESS } from "@holdfast/quotes";
import { AEVUM_NETWORK, HOLDFAST_SCHEME, PaymentRequiredSchema, type PaymentRequirement } from "@holdfast/quotes/x402";

export interface Pinned {
  chainId: number;
  token: Address;
  escrow: Address;
  /** If set, only these merchants may be paid. */
  merchants?: Address[];
}

export interface Limits {
  maxPerCall: bigint;
  remainingBudget: bigint;
}

export const MAX_402_BYTES = 32_768;
const MAX_AUTH_WINDOW = 86_400;

const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export type GuardResult = { ok: true; req: PaymentRequirement } | { ok: false; reasons: string[] };

export async function check402(rawText: string, opts: { pinned: Pinned; limits: Limits; payer: Address; resourcePath: string; now?: number }): Promise<GuardResult> {
  const { pinned, limits, payer } = opts;
  const now = BigInt(Math.floor((opts.now ?? Date.now()) / 1000));
  if (rawText.length > MAX_402_BYTES) return { ok: false, reasons: [`402 body is ${rawText.length} bytes (max ${MAX_402_BYTES})`] };
  let raw: unknown;
  try {
    raw = JSON.parse(rawText);
  } catch {
    return { ok: false, reasons: ["402 body is not JSON"] };
  }
  const parsed = PaymentRequiredSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reasons: parsed.error.issues.slice(0, 5).map((i) => `schema: ${i.path.join(".")} ${i.message}`) };
  const req = parsed.data.accepts.find((a) => a.scheme === HOLDFAST_SCHEME && a.network === AEVUM_NETWORK);
  if (!req) return { ok: false, reasons: ["no holdfast-exact option on aevum-testnet"] };
  const r: string[] = [];
  const q = req.quote.quote;
  const a = req.authorization;

  // Where the money goes.
  if (req.chainId !== pinned.chainId) r.push(`chainId ${req.chainId} is not the pinned ${pinned.chainId}`);
  if (req.quote.chainId !== pinned.chainId) r.push("quote is for another chain");
  if (!eq(req.asset, pinned.token)) r.push(`asset ${req.asset} is not tUSD8 ${pinned.token}`);
  if (!eq(req.payTo, pinned.escrow)) r.push(`payTo ${req.payTo} is not the pinned escrow ${pinned.escrow}`);
  if (!eq(req.quote.escrow, pinned.escrow)) r.push("quote names another escrow");
  if (!eq(a.message.to, pinned.escrow)) r.push("authorization pays someone other than the escrow");
  if (pinned.merchants && !pinned.merchants.some((m) => eq(m, q.merchant))) r.push(`merchant ${q.merchant} is not on the allowlist`);

  // How much.
  if (q.amount !== req.maxAmountRequired || a.message.value !== q.amount) r.push("amounts disagree (maxAmountRequired / quote / authorization)");
  if (q.amount <= 0n) r.push("amount is zero");
  if (q.amount > limits.maxPerCall) r.push(`price ${q.amount} exceeds max-per-call ${limits.maxPerCall}`);
  if (q.amount > limits.remainingBudget) r.push(`price ${q.amount} exceeds remaining budget ${limits.remainingBudget}`);

  // What gets signed: recompute, never trust.
  const d = tusd8Domain(pinned.chainId, pinned.token);
  if (a.domain.name !== d.name || a.domain.version !== d.version || a.domain.chainId !== d.chainId || !eq(a.domain.verifyingContract, d.verifyingContract)) r.push("EIP-712 domain is not tUSD8 on Aevum");
  if (a.message.nonce.toLowerCase() !== authorizationNonce(pinned.escrow, q.merchant, q.orderId).toLowerCase()) r.push("authorization nonce is not the per-order nonce");
  if (req.deliverMessage !== deliverMessage(q.merchant, q.orderId)) r.push("deliverMessage is not the Holdfast delivery message for this order");
  if (memoHashOf(req.quote.memo) !== q.memoHash) r.push("memo does not match memoHash");
  if (q.payer !== ZERO_ADDRESS && !eq(q.payer, payer)) r.push("quote is reserved for another payer");
  if (q.validUntil <= now) r.push("quote expired");
  if (q.validUntil > now + 86_400n) r.push("quote valid for more than a day");
  if (a.minValidForSeconds > a.maxValidForSeconds || a.maxValidForSeconds > MAX_AUTH_WINDOW) r.push("authorization window is out of range");
  if (!opts.resourcePath || !req.resource.endsWith(opts.resourcePath)) r.push(`resource ${req.resource} is not what was requested`);
  if (r.length === 0) {
    const signer = await recoverTypedDataAddress({ ...quoteTypedData(pinned.chainId, pinned.escrow, q), signature: req.quote.merchantSig }).catch(() => null);
    if (!signer || !eq(signer, q.merchant)) r.push("merchant signature does not recover to the merchant");
  }
  return r.length ? { ok: false, reasons: r } : { ok: true, req };
}

/** validBefore: long enough to survive the soft zone (so the watchtower can re-submit), within the 24 h cap. */
export function chooseValidBefore(req: PaymentRequirement, now = Date.now()): { validAfter: bigint; validBefore: bigint } {
  const t = Math.floor(now / 1000);
  const want = Math.max(req.authorization.minValidForSeconds + 1800, 6 * 3600);
  const span = Math.min(req.authorization.maxValidForSeconds - 300, want);
  return { validAfter: BigInt(t - 60), validBefore: BigInt(t + span) };
}
