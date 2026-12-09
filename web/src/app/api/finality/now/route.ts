import { finalityNow } from "@holdfast/server";
import { ctx, handle, json } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Live frontier: head, batches, verified block, soft-zone lag in blocks and seconds (cached 2 s). */
export const GET = handle(async (req) => {
  const x = await ctx(req);
  return json(await finalityNow(x.cl, x.db), { headers: { "cache-control": "public, max-age=2" } });
});
