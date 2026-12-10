import { agentDataResponse } from "@holdfast/server";
import { ctx, handle } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Paid data for agents (x402-like, scheme "holdfast-exact"); see packages/quotes/src/x402.ts.
 *  no X-PAYMENT        -> 402 + payment requirements (signed quote, EIP-3009 typed data, on-chain policy)
 *  valid X-PAYMENT     -> 200 + data + X-PAYMENT-RESPONSE, or 202 + Retry-After while waiting for Settled
 *  rejected X-PAYMENT  -> 402 + fresh requirements + `error`
 */
export const GET = handle(async (req, { params }: { params: Promise<{ topic: string }> }) => {
  const { topic } = await params;
  return agentDataResponse(await ctx(req), topic, req);
});
