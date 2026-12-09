import { randomBytes } from "node:crypto";
import { deliverDue, enqueue, HoldfastError, hit } from "@holdfast/server";
import { ctx, handle, json } from "@/lib/api";
import { requireMerchant } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Send a signed `test.ping` to every endpoint now. */
export const POST = handle(async (req) => {
  const x = await ctx(req);
  const m = await requireMerchant(x.c);
  if (!hit(x.db, `whtest:${m}`, 60, 5)) throw new HoldfastError("rate_limited", "Too many test sends. Wait a minute.", 429);
  const n = enqueue(x.db, m, "test.ping", "evt_test_" + randomBytes(6).toString("hex"), { merchant: m, message: "Hello from Holdfast" });
  const r = await deliverDue(x.db);
  return json({ queued: n, ...r });
});
