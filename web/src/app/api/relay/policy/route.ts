import { z } from "zod";
import { PolicySchema, zAddress, zHexSig, zUint } from "@holdfast/quotes";
import { relayPolicy } from "@holdfast/server";
import { body, ctx, handle, json } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ merchant: zAddress, policy: PolicySchema, deadline: zUint, signature: zHexSig });

/** Relay setPolicyWithSig so merchants need no gas. */
export const POST = handle(async (req) => {
  const x = await ctx(req);
  const b = await body(req, Body);
  const r = await relayPolicy(x.c, x.cl, x.db, b.merchant, b.policy, b.deadline, b.signature, { ipHash: x.ipHash });
  return json(r, { status: 202 });
});
