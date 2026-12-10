/**
 * The gasless relayer. Anyone on the internet can call it and every transaction costs our tQDAY, so:
 *  1. chain 44005 (or the configured local chain); escrow address fixed server-side; only
 *     payWithAuthorization / setPolicyWithSig, never arbitrary calls;
 *  2. merchant quote signature valid; not expired; not cancelled;
 *  3. EIP-3009 nonce == authorizationNonce(merchant, orderId), to == escrow, value == amount;
 *  4. validBefore at least (p95 time-to-verified + 15 min) and at most 24 h ahead, so the watchtower can re-submit;
 *  5. order not Paid on chain and not in flight (row lock in SQLite);
 *  6. rate limits per IP / payer / merchant and a global daily cap (SQLite, survive restarts);
 *  7. eth_call simulation passes; then a legacy tx, and the full authorization is stored for the watchtower.
 */
import { parseSignature, recoverTypedDataAddress, verifyTypedData, type Address, type Hex } from "viem";
import { holdfastEscrowAbi } from "@aevum-kit/aevum";
import {
  authorizationNonce,
  policyTypedData,
  quoteDigest,
  quoteToJson,
  receiveAuthTypedData,
  type AuthorizationWire,
  type Policy,
  type SignedQuote,
} from "@holdfast/quotes";
import type { Config } from "./config";
import type { Clients } from "./chain";
import { dailyAdd, hit } from "./ratelimit";
import { HoldfastError, explainRevert } from "./errors";
import { minAuthWindowSec } from "./stats";
import { keeperAction, type DB } from "./db";
import { log } from "./log";
import { withNonce, maxRead, simulateFresh } from "./sender";

export interface RelayContext {
  ipHash: string;
  now?: number;
}

export const LIMITS = { perIpPerMin: 10, perPayerPerMin: 5, perMerchantPerMin: 60 };

export async function relayPay(
  c: Config,
  cl: Clients,
  db: DB,
  sq: SignedQuote,
  auth: AuthorizationWire,
  ctx: RelayContext,
): Promise<{ txHash: Hex; merchant: Address; orderId: Hex; payer: Address }> {
  const now = ctx.now ?? Date.now();
  const nowSec = BigInt(Math.floor(now / 1000));
  const q = sq.quote;
  if (!cl.relayer) throw new HoldfastError("relayer_offline", "The gasless relayer is not configured.", 503, "Pay with approve + pay from your wallet instead.");

  // 1. chain + escrow
  if (sq.chainId !== c.CHAIN_ID) throw new HoldfastError("wrong_chain", `This quote is for chain ${sq.chainId}, not Aevum (${c.CHAIN_ID}).`, 400);
  if (sq.escrow.toLowerCase() !== c.ESCROW_ADDRESS.toLowerCase()) throw new HoldfastError("wrong_escrow", "This quote names a different escrow contract.", 400);

  // 6. rate limits (cheap checks before any RPC)
  if (!hit(db, `relay:ip:${ctx.ipHash}`, 60, LIMITS.perIpPerMin, now)) throw new HoldfastError("rate_limited", "Too many payments from this network. Wait a minute.", 429);
  if (!hit(db, `relay:payer:${auth.from.toLowerCase()}`, 60, LIMITS.perPayerPerMin, now)) throw new HoldfastError("rate_limited", "Too many payments from this wallet. Wait a minute.", 429);
  if (!hit(db, `relay:merchant:${q.merchant.toLowerCase()}`, 60, LIMITS.perMerchantPerMin, now)) throw new HoldfastError("rate_limited", "This merchant is receiving too many payments right now. Wait a minute.", 429);

  // 2. quote
  if (q.amount <= 0n || q.amount > 2n ** 96n - 1n) throw new HoldfastError("bad_amount", "Quote amount is out of range.", 400);
  if (q.validUntil < nowSec) {
    const ago = Number(nowSec - q.validUntil);
    throw new HoldfastError("quote_expired", `This quote expired ${ago < 120 ? `${ago} seconds` : `${Math.round(ago / 60)} minutes`} ago.`, 409, "Ask the merchant for a new link.");
  }
  if (q.payer !== "0x0000000000000000000000000000000000000000" && q.payer.toLowerCase() !== auth.from.toLowerCase()) {
    throw new HoldfastError("wrong_payer", "This quote is reserved for a different payer.", 403);
  }
  const quoteOk = await cl.pub
    .verifyHash({ address: q.merchant, hash: quoteDigest(c.CHAIN_ID, c.ESCROW_ADDRESS, q), signature: sq.merchantSig })
    .catch(() => false);
  if (!quoteOk) throw new HoldfastError("bad_merchant_signature", "The merchant's signature on this quote is not valid.", 400, "The link may have been altered.");

  // 3 + 4. authorization
  const nonce = authorizationNonce(c.ESCROW_ADDRESS, q.merchant, q.orderId);
  const authMsg = { from: auth.from, to: c.ESCROW_ADDRESS, value: q.amount, validAfter: auth.validAfter, validBefore: auth.validBefore, nonce };
  const td = receiveAuthTypedData(c.CHAIN_ID, c.TUSD8_ADDRESS, authMsg);
  const signer = await recoverTypedDataAddress({ ...td, signature: auth.signature }).catch(() => null);
  if (!signer || signer.toLowerCase() !== auth.from.toLowerCase()) {
    throw new HoldfastError("bad_payer_signature", "The payment signature does not match this order (amount, escrow or nonce).", 400, "Sign again.");
  }
  if (auth.validAfter >= nowSec) throw new HoldfastError("auth_not_yet_valid", "The payment signature is not valid yet.", 400);
  const minWindow = BigInt(minAuthWindowSec(db, c.AUTH_WINDOW_MARGIN_SEC, now));
  if (auth.validBefore < nowSec + minWindow) {
    throw new HoldfastError(
      "auth_window_short",
      `The signature must stay valid for at least ${Math.ceil(Number(minWindow) / 60)} minutes, so a rollback can be re-submitted before it expires.`,
      400,
      "Sign again with a later validBefore.",
    );
  }
  if (auth.validBefore > nowSec + BigInt(c.MAX_AUTH_WINDOW_SEC) + 60n) throw new HoldfastError("auth_window_long", "The signature may stay valid for at most 24 hours.", 400);

  // 5. not paid, not in flight
  const pay = await cl.pub.readContract({ address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "paymentOf", args: [q.merchant, q.orderId] });
  if (pay.state !== 0) throw new HoldfastError("already_paid", "This order is already paid.", 409, "Open the receipt to follow it.");
  const m = q.merchant.toLowerCase();
  const o = q.orderId.toLowerCase();
  const claim = db.$client.transaction(() => {
    const existing = db.$client.prepare("SELECT status, submitted_at AS s FROM authorizations WHERE merchant=? AND order_id=?").get(m, o) as { status: string; s: number | null } | undefined;
    if (existing && !["failed"].includes(existing.status)) return false;
    db.$client
      .prepare(
        `INSERT INTO authorizations(merchant, order_id, payer, amount, valid_after, valid_before, signature, quote_json, merchant_sig, status, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, 'inflight', ?)
         ON CONFLICT(merchant, order_id) DO UPDATE SET payer=excluded.payer, valid_after=excluded.valid_after, valid_before=excluded.valid_before,
           signature=excluded.signature, quote_json=excluded.quote_json, merchant_sig=excluded.merchant_sig, status='inflight', last_error=NULL`,
      )
      .run(m, o, auth.from.toLowerCase(), q.amount.toString(), auth.validAfter.toString(), Number(auth.validBefore), auth.signature, JSON.stringify(quoteToJson(q)), sq.merchantSig, now);
    return true;
  })();
  if (!claim) throw new HoldfastError("in_flight", "A payment for this order is already being submitted.", 409, "Open the receipt to follow it.");

  try {
    if (!dailyAdd(db, "relayer.tx", 1n, BigInt(c.RELAYER_DAILY_TX_LIMIT), now)) {
      throw new HoldfastError("daily_cap", "The relayer reached today's transaction cap.", 503, "Pay with approve + pay from your wallet, or try tomorrow.");
    }
    const { v, r, s } = parseSignature(auth.signature);
    const args = [q, sq.merchantSig, auth.from, auth.validAfter, auth.validBefore, Number(v ?? 27n), r, s] as const;
    // 7. simulate, then send (legacy)
    try {
      await simulateFresh(() => cl.pub.simulateContract({ account: cl.relayer!.account, address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "payWithAuthorization", args }));
    } catch (e) {
      throw explainRevert(e);
    }
    const relayer = cl.relayer;
    const txHash = await withNonce(cl.pub, relayer, (nonce) =>
      relayer.writeContract({ address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "payWithAuthorization", args, type: "legacy", gas: 300_000n, nonce }),
    );
    db.$client.prepare("UPDATE authorizations SET status='submitted', tx_hash=?, submitted_at=? WHERE merchant=? AND order_id=?").run(txHash, now, m, o);
    cl.engine.markSubmitted(txHash, now);
    keeperAction(db, "relay.pay", { txHash, merchant: q.merchant, orderId: q.orderId, amount: q.amount.toString() });
    log.info({ txHash, merchant: q.merchant, orderId: q.orderId }, "relayed payment");
    return { txHash, merchant: q.merchant, orderId: q.orderId, payer: auth.from };
  } catch (e) {
    const err = e instanceof HoldfastError ? e : explainRevert(e);
    db.$client.prepare("UPDATE authorizations SET status='failed', last_error=? WHERE merchant=? AND order_id=?").run(err.message, m, o);
    throw err;
  }
}

export async function relayPolicy(
  c: Config,
  cl: Clients,
  db: DB,
  merchant: Address,
  policy: Policy,
  deadline: bigint,
  sig: Hex,
  ctx: RelayContext,
): Promise<{ txHash: Hex }> {
  const now = ctx.now ?? Date.now();
  if (!cl.relayer) throw new HoldfastError("relayer_offline", "The gasless relayer is not configured.", 503);
  if (!hit(db, `policy:ip:${ctx.ipHash}`, 60, 5, now)) throw new HoldfastError("rate_limited", "Too many policy updates. Wait a minute.", 429);
  if (!hit(db, `policy:merchant:${merchant.toLowerCase()}`, 3600, 20, now)) throw new HoldfastError("rate_limited", "Too many policy updates for this merchant this hour.", 429);
  if (deadline < BigInt(Math.floor(now / 1000))) throw new HoldfastError("policy_sig_expired", "The policy signature expired.", 409, "Sign again.");
  if (deadline > BigInt(Math.floor(now / 1000) + 3600)) throw new HoldfastError("deadline_too_far", "Policy signatures may be valid for at most 1 hour.", 400);
  const nonce = await maxRead(() => cl.pub.readContract({ address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "policyNonce", args: [merchant] }));
  const ok = await verifyTypedData({ address: merchant, ...policyTypedData(c.CHAIN_ID, c.ESCROW_ADDRESS, merchant, policy, nonce, deadline), signature: sig }).catch(() => false);
  // EIP-1271 merchants: fall back to the chain check during simulation.
  if (!dailyAdd(db, "relayer.tx", 1n, BigInt(c.RELAYER_DAILY_TX_LIMIT), now)) throw new HoldfastError("daily_cap", "The relayer reached today's transaction cap.", 503);
  const args = [merchant, { ...policy, minHoldSeconds: policy.minHoldSeconds, settleStage: policy.settleStage }, deadline, sig] as const;
  try {
    await simulateFresh(() => cl.pub.simulateContract({ account: cl.relayer!.account, address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "setPolicyWithSig", args }));
  } catch (e) {
    throw ok ? explainRevert(e) : new HoldfastError("bad_policy_signature", "The policy signature is not the merchant's.", 400, "Sign again with the merchant wallet.");
  }
  const relayer = cl.relayer;
  const txHash = await withNonce(cl.pub, relayer, (nonce) =>
    relayer.writeContract({ address: c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "setPolicyWithSig", args, type: "legacy", gas: 150_000n, nonce }),
  );
  keeperAction(db, "relay.policy", { txHash, merchant });
  return { txHash };
}
