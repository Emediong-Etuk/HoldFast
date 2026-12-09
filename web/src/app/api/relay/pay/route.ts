import { z } from "zod";
import { AuthorizationSchema, SignedQuoteSchema } from "@holdfast/quotes";
import { relayPay } from "@holdfast/server";
import { body, ctx, handle, json } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ signedQuote: SignedQuoteSchema, authorization: AuthorizationSchema });

/** Relay a gasless payment. Returns the tx hash at once; follow it at /api/orders/:merchant/:orderId. */
export const POST = handle(async (req) => {
  const x = await ctx(req);
  const b = await body(req, Body);
  const r = await relayPay(x.c, x.cl, x.db, b.signedQuote, b.authorization, { ipHash: x.ipHash });
  return json({ ...r, stage: "PENDING", receipt: `/receipt/${r.merchant}/${r.orderId}` }, { status: 202 });
});
