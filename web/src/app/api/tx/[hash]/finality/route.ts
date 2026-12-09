import { z } from "zod";
import { HoldfastError, hit } from "@holdfast/server";
import { ctx, handle, json } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cache = new Map<string, { at: number; body: unknown }>();

/** Finality ladder for any Aevum transaction (public). Cached 2 s per hash. */
export const GET = handle(async (req, { params }: { params: Promise<{ hash: string }> }) => {
  const hash = z.string().regex(/^0x[0-9a-fA-F]{64}$/, "expected a 32-byte transaction hash").parse((await params).hash).toLowerCase();
  const hitc = cache.get(hash);
  if (hitc && Date.now() - hitc.at < 2000) return json(hitc.body, { headers: { "x-cache": "hit" } });
  const x = await ctx(req);
  if (!hit(x.db, `txf:ip:${x.ipHash}`, 60, 120)) throw new HoldfastError("rate_limited", "Too many lookups. Wait a minute.", 429);
  const f = await x.cl.engine.getFinality(hash);
  const out = { ...f, explorer: `${x.c.EXPLORER_URL}/tx/${hash}` };
  cache.set(hash, { at: Date.now(), body: out });
  if (cache.size > 5000) cache.clear();
  return json(out);
});
