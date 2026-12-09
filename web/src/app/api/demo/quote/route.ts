import { z } from "zod";
import { encodeSignedQuote, quoteToJson, zAddress } from "@holdfast/quotes";
import { HoldfastError, PRODUCTS, hit, minAuthWindowSec, productById, signDemoQuote } from "@holdfast/server";
import { body, ctx, handle, json } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ product: z.enum(["pulse", "license", "dataset"]), payer: zAddress.optional() });

export const GET = handle(async () => json({ products: PRODUCTS.map((p) => ({ ...p, price: p.price.toString() })) }));

/** A fresh demo quote signed by the demo merchant. */
export const POST = handle(async (req) => {
  const x = await ctx(req);
  if (!hit(x.db, `quote:ip:${x.ipHash}`, 60, 30)) throw new HoldfastError("rate_limited", "Too many quotes. Wait a minute.", 429);
  const b = await body(req, Body);
  const sq = await signDemoQuote(x.c, productById(b.product)!, b.payer);
  const minWindow = minAuthWindowSec(x.db, x.c.AUTH_WINDOW_MARGIN_SEC);
  return json({
    signedQuote: { ...sq, quote: quoteToJson(sq.quote) },
    link: `/pay#q=${encodeSignedQuote(sq)}`,
    token: x.c.TUSD8_ADDRESS,
    authWindow: { minSeconds: minWindow, maxSeconds: x.c.MAX_AUTH_WINDOW_SEC, recommendedSeconds: Math.min(x.c.MAX_AUTH_WINDOW_SEC - 600, Math.max(minWindow + 1800, 6 * 3600)) },
  });
});
