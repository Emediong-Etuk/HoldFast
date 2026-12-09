import { z } from "zod";
import { addEndpoint, deliveryLog, HoldfastError, listEndpoints, removeEndpoint, SsrfError, WEBHOOK_EVENTS } from "@holdfast/server";
import { body, ctx, handle, json } from "@/lib/api";
import { requireMerchant } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** List the signed-in merchant's endpoints (secrets shown masked) and the delivery log. */
export const GET = handle(async (req) => {
  const x = await ctx(req);
  const m = await requireMerchant(x.c);
  const eps = listEndpoints(x.db, m).map((e) => ({ ...e, secret: e.secret.slice(0, 10) + "…" }));
  return json({ merchant: m, endpoints: eps, deliveries: deliveryLog(x.db, m), events: WEBHOOK_EVENTS });
});

/** Add an endpoint. The full secret is returned once. */
export const POST = handle(async (req) => {
  const x = await ctx(req);
  const m = await requireMerchant(x.c);
  const b = await body(req, z.object({ url: z.string().max(500), events: z.union([z.literal("*"), z.array(z.enum(WEBHOOK_EVENTS)).min(1)]).default("*") }));
  try {
    return json(addEndpoint(x.db, m, b.url, b.events), { status: 201 });
  } catch (e) {
    if (e instanceof SsrfError) throw new HoldfastError("bad_webhook_url", e.message, 400, "Use a public https:// URL.");
    throw e;
  }
});

export const DELETE = handle(async (req) => {
  const x = await ctx(req);
  const m = await requireMerchant(x.c);
  const id = z.string().regex(/^we_[0-9a-f]{16}$/).parse(new URL(req.url).searchParams.get("id"));
  if (!removeEndpoint(x.db, m, id)) throw new HoldfastError("not_found", "No such endpoint.", 404);
  return json({ ok: true });
});
