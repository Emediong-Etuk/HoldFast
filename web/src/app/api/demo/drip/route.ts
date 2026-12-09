import { z } from "zod";
import { zAddress } from "@holdfast/quotes";
import { drip } from "@holdfast/server";
import { body, ctx, handle, json } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ address: zAddress, product: z.enum(["pulse", "license", "dataset"]) });

/** Send exactly the demo price in tUSD8 to a brand-new burner. */
export const POST = handle(async (req) => {
  const x = await ctx(req);
  const b = await body(req, Body);
  return json(await drip(x.c, x.cl, x.db, b.address, b.product, x.ipHash), { status: 202 });
});
