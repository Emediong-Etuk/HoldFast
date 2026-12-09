import { zAddress, zBytes32 } from "@holdfast/quotes";
import { orderView } from "@holdfast/server";
import { ctx, handle, json } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** On-chain payment + finality ladder + evidence. */
export const GET = handle(async (req, { params }: { params: Promise<{ merchant: string; orderId: string }> }) => {
  const p = await params;
  const merchant = zAddress.parse(p.merchant);
  const orderId = zBytes32.parse(p.orderId);
  const x = await ctx(req);
  return json(await orderView(x.c, x.cl, x.db, merchant, orderId));
});
