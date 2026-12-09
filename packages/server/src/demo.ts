/**
 * The demo store: three real digital goods sold by the demo merchant, priced in tUSD8.
 * Quotes are signed server-side by DEMO_MERCHANT_PRIVATE_KEY (merchant's own key, never a user's).
 */
import { createHmac } from "node:crypto";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { memoHashOf, quoteTypedData, randomOrderId, ZERO_ADDRESS, formatTusd8, type Quote, type SignedQuote } from "@holdfast/quotes";
import type { Config } from "./config";

export interface Product {
  id: "pulse" | "license" | "dataset";
  title: string;
  blurb: string;
  price: bigint;
  delivery: "instant-if-policy" | "on-settled";
}

export const PRODUCTS: Product[] = [
  { id: "pulse", title: "Chain pulse report", blurb: "Live Aevum finality lag, tUSD8 volume and gas, as JSON.", price: 10_000n, delivery: "instant-if-policy" },
  { id: "license", title: "License key", blurb: "A signed, verifiable license key for Holdfast Pro (demo).", price: 50_000n, delivery: "instant-if-policy" },
  { id: "dataset", title: "Pro dataset", blurb: "Every finality sample we recorded, as CSV. Delivered only at Settled.", price: 500_000n, delivery: "on-settled" },
];

export function productById(id: string): Product | undefined {
  return PRODUCTS.find((p) => p.id === id);
}

/** Demo merchant policy (Build prompt 7). */
export function demoPolicy(keeper: Address) {
  return { keeper, minHoldSeconds: 10, settleStage: 3, instantDeliveryMax: 50_000n, maxUnsettledPerPayer: 200_000n };
}

export async function signDemoQuote(c: Config, product: Product, payer: Address = ZERO_ADDRESS, validForSec = 1800): Promise<SignedQuote> {
  if (!c.DEMO_MERCHANT_PRIVATE_KEY) throw new Error("DEMO_MERCHANT_PRIVATE_KEY is not configured");
  const merchant = privateKeyToAccount(c.DEMO_MERCHANT_PRIVATE_KEY);
  const memo = { item: product.id, title: product.title, price: formatTusd8(product.price), delivery: product.delivery };
  const quote: Quote = {
    merchant: merchant.address,
    orderId: randomOrderId(),
    amount: product.price,
    payer,
    validUntil: BigInt(Math.floor(Date.now() / 1000) + validForSec),
    memoHash: memoHashOf(memo),
  };
  const merchantSig = await merchant.signTypedData(quoteTypedData(c.CHAIN_ID, c.ESCROW_ADDRESS, quote));
  return { quote, merchantSig, memo, chainId: c.CHAIN_ID, escrow: c.ESCROW_ADDRESS };
}

/** The good itself: HMAC(serverSecret, merchant|orderId|payer). Deterministic, so no database is needed. */
export function deliveryToken(secret: string, merchant: Address, orderId: Hex, payer: Address): string {
  return "hf_" + createHmac("sha256", secret).update(`${merchant.toLowerCase()}|${orderId.toLowerCase()}|${payer.toLowerCase()}`).digest("hex").slice(0, 40);
}
