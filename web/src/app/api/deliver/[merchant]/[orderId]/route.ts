import { zAddress, zBytes32, zHexSig } from "@holdfast/quotes";
import { deliver, goodFor, PRODUCTS, HoldfastError } from "@holdfast/server";
import { ctx, handle, json } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Release the digital good when the merchant's on-chain policy allows.
 * Headers: x-holdfast-payer, x-holdfast-signature (EIP-191 over `holdfast:deliver:<merchant>:<orderId>`).
 */
export const GET = handle(async (req, { params }: { params: Promise<{ merchant: string; orderId: string }> }) => {
  const p = await params;
  const merchant = zAddress.parse(p.merchant);
  const orderId = zBytes32.parse(p.orderId);
  const payer = zAddress.parse(req.headers.get("x-holdfast-payer") ?? "");
  const sig = zHexSig.parse(req.headers.get("x-holdfast-signature") ?? "");
  const x = await ctx(req);
  const d = await deliver(x.c, x.cl, x.db, merchant, orderId, payer, sig, x.ipHash);
  if (!d.deliver) return json(d, { status: 202, headers: { "retry-after": String(Math.min(600, Math.max(15, d.etaSec ?? 60))) } });
  let good: unknown = { licenseKey: d.token };
  if (merchant.toLowerCase() === x.c.demoMerchantAddress?.toLowerCase()) {
    const product = PRODUCTS.find((q) => q.price === BigInt(d.amount));
    if (!product) throw new HoldfastError("unknown_product", "This order does not match a demo product.", 404);
    good = await goodFor(x.c, x.cl, x.db, product.id, d.token, payer);
  }
  return json({ ...d, good });
});
