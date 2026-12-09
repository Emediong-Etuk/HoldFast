import {
  encodeAbiParameters,
  getAddress,
  hashTypedData,
  isAddress,
  isHex,
  keccak256,
  toBytes,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { z } from "zod";

// ------------------------------------------------------------------ types

/** A merchant-signed price for one order. Mirrors `Quote` in HoldfastEscrow.sol. */
export interface Quote {
  merchant: Address;
  orderId: Hex;
  /** tUSD8 base units (6 decimals). */
  amount: bigint;
  /** 0x000…000 = anyone may pay. */
  payer: Address;
  /** Unix seconds. */
  validUntil: bigint;
  memoHash: Hex;
}

/** Mirrors `Policy` in HoldfastEscrow.sol. */
export interface Policy {
  keeper: Address;
  minHoldSeconds: number;
  /** 2 = virtualized, 3 = verified. */
  settleStage: number;
  instantDeliveryMax: bigint;
  maxUnsettledPerPayer: bigint;
}

/** The off-chain order description whose keccak256 is `memoHash`. */
export interface Memo {
  item: string;
  title?: string;
  price: string;
  delivery: "instant-if-policy" | "on-settled";
  [k: string]: string | undefined;
}

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const;
export const TUSD8_DECIMALS = 6;

// ------------------------------------------------------------------ EIP-712

export function holdfastDomain(chainId: number, escrow: Address) {
  return { name: "Holdfast", version: "1", chainId, verifyingContract: escrow } as const;
}

export const quoteTypes = {
  Quote: [
    { name: "merchant", type: "address" },
    { name: "orderId", type: "bytes32" },
    { name: "amount", type: "uint256" },
    { name: "payer", type: "address" },
    { name: "validUntil", type: "uint64" },
    { name: "memoHash", type: "bytes32" },
  ],
} as const;

export const setPolicyTypes = {
  SetPolicy: [
    { name: "merchant", type: "address" },
    { name: "keeper", type: "address" },
    { name: "minHoldSeconds", type: "uint32" },
    { name: "settleStage", type: "uint8" },
    { name: "instantDeliveryMax", type: "uint96" },
    { name: "maxUnsettledPerPayer", type: "uint96" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export function quoteTypedData(chainId: number, escrow: Address, q: Quote) {
  return {
    domain: holdfastDomain(chainId, escrow),
    types: quoteTypes,
    primaryType: "Quote" as const,
    message: q,
  };
}

/** Same as `HoldfastEscrow.quoteDigest(q)`. */
export function quoteDigest(chainId: number, escrow: Address, q: Quote): Hex {
  return hashTypedData(quoteTypedData(chainId, escrow, q));
}

export function policyTypedData(
  chainId: number,
  escrow: Address,
  merchant: Address,
  p: Policy,
  nonce: bigint,
  deadline: bigint,
) {
  return {
    domain: holdfastDomain(chainId, escrow),
    types: setPolicyTypes,
    primaryType: "SetPolicy" as const,
    message: {
      merchant,
      keeper: p.keeper,
      minHoldSeconds: p.minHoldSeconds,
      settleStage: p.settleStage,
      instantDeliveryMax: p.instantDeliveryMax,
      maxUnsettledPerPayer: p.maxUnsettledPerPayer,
      nonce,
      deadline,
    },
  };
}

/** tUSD8 EIP-712 domain (name "tUSD8", version "2"). */
export function tusd8Domain(chainId: number, token: Address) {
  return { name: "tUSD8", version: "2", chainId, verifyingContract: token } as const;
}

export const receiveWithAuthorizationTypes = {
  ReceiveWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

export interface ReceiveAuthorization {
  from: Address;
  /** Must be the escrow. */
  to: Address;
  value: bigint;
  validAfter: bigint;
  validBefore: bigint;
  /** Must be `authorizationNonce(escrow, merchant, orderId)`. */
  nonce: Hex;
}

export function receiveAuthTypedData(chainId: number, token: Address, a: ReceiveAuthorization) {
  return {
    domain: tusd8Domain(chainId, token),
    types: receiveWithAuthorizationTypes,
    primaryType: "ReceiveWithAuthorization" as const,
    message: a,
  };
}

/** Same as `HoldfastEscrow.authorizationNonce(merchant, orderId)`. */
export function authorizationNonce(escrow: Address, merchant: Address, orderId: Hex): Hex {
  return keccak256(
    encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "bytes32" }], [escrow, merchant, orderId]),
  );
}

/** Build the authorization a payer signs for a quote. */
export function authorizationFor(
  escrow: Address,
  q: Quote,
  from: Address,
  validBefore: bigint,
  validAfter = 0n,
): ReceiveAuthorization {
  return { from, to: escrow, value: q.amount, validAfter, validBefore, nonce: authorizationNonce(escrow, q.merchant, q.orderId) };
}

// ------------------------------------------------------------------ helpers

/** 32 random bytes (never sequential). */
export function randomOrderId(): Hex {
  const b = new Uint8Array(32);
  globalThis.crypto.getRandomValues(b);
  return toHex(b);
}

/** JSON with sorted keys and no whitespace, so the same memo always hashes the same. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(",")}}`;
}

export function memoHashOf(memo: Memo | Record<string, unknown>): Hex {
  return keccak256(toBytes(canonicalJson(memo)));
}

/** "0.05" -> 50000n (6 decimals). Rejects more than 6 decimals and negatives. */
export function parseTusd8(s: string): bigint {
  if (!/^\d+(\.\d{1,6})?$/.test(s.trim())) throw new Error(`Not a tUSD8 amount: ${s}`);
  const [w, f = ""] = s.trim().split(".");
  return BigInt(w) * 1_000_000n + BigInt(f.padEnd(6, "0"));
}

/** 50000n -> "0.05" */
export function formatTusd8(v: bigint): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const w = a / 1_000_000n;
  const f = (a % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${w}${f ? "." + f : ""}`;
}

/** Message the payer signs (EIP-191) to collect a delivery. */
export function deliverMessage(merchant: Address, orderId: Hex): string {
  return `holdfast:deliver:${merchant.toLowerCase()}:${orderId.toLowerCase()}`;
}

// ------------------------------------------------------------------ zod schemas (wire formats)

export const zAddress = z
  .string()
  .max(42)
  .refine((s) => isAddress(s, { strict: false }), "invalid address")
  .transform((s) => getAddress(s));
export const zBytes32 = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/, "expected 32-byte hex")
  .transform((s) => s.toLowerCase() as Hex);
export const zHexSig = z
  .string()
  .max(1000)
  .refine((s) => isHex(s) && s.length >= 132, "invalid signature")
  .transform((s) => s as Hex);
export const zUint = z
  .union([z.string().regex(/^\d{1,78}$/), z.number().int().nonnegative()])
  .transform((v) => BigInt(v));

export const QuoteSchema = z.object({
  merchant: zAddress,
  orderId: zBytes32,
  amount: zUint,
  payer: zAddress,
  validUntil: zUint,
  memoHash: zBytes32,
});

export const MemoSchema = z
  .object({ item: z.string().max(80), title: z.string().max(120).optional(), price: z.string().max(20) })
  .catchall(z.string().max(200));

export const SignedQuoteSchema = z.object({
  quote: QuoteSchema,
  merchantSig: zHexSig,
  memo: MemoSchema.optional(),
  chainId: z.number().int(),
  escrow: zAddress,
});
export type SignedQuote = z.output<typeof SignedQuoteSchema>;

export const AuthorizationSchema = z.object({
  from: zAddress,
  validAfter: zUint,
  validBefore: zUint,
  signature: zHexSig,
});
export type AuthorizationWire = z.output<typeof AuthorizationSchema>;

export const PolicySchema = z.object({
  keeper: zAddress,
  minHoldSeconds: z.number().int().min(0).max(86400),
  settleStage: z.union([z.literal(2), z.literal(3)]),
  instantDeliveryMax: zUint,
  maxUnsettledPerPayer: zUint,
});

/** JSON-safe form of a quote (bigints as decimal strings). */
export function quoteToJson(q: Quote) {
  return { ...q, amount: q.amount.toString(), validUntil: q.validUntil.toString() };
}
export function policyToJson(p: Policy) {
  return { ...p, instantDeliveryMax: p.instantDeliveryMax.toString(), maxUnsettledPerPayer: p.maxUnsettledPerPayer.toString() };
}

function b64urlEncode(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(s: string): string {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(pad);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** Encode a signed quote for a payment link fragment (`/pay#q=…`). */
export function encodeSignedQuote(sq: SignedQuote): string {
  return b64urlEncode(JSON.stringify({ ...sq, quote: quoteToJson(sq.quote) }));
}

export function decodeSignedQuote(s: string): SignedQuote {
  if (s.length > 4000) throw new Error("Payment link too long");
  return SignedQuoteSchema.parse(JSON.parse(b64urlDecode(s)));
}

export function encodeBase64Json(v: unknown): string {
  return b64urlEncode(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
}
export function decodeBase64Json(s: string): unknown {
  if (s.length > 8000) throw new Error("payload too long");
  return JSON.parse(b64urlDecode(s.trim()));
}
