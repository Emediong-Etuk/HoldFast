import { z } from "zod";
import { cookies } from "next/headers";
import { zHexSig } from "@holdfast/quotes";
import { HoldfastError, hit, newNonce, sessionToken, verifySiwe } from "@holdfast/server";
import { body, ctx, handle, json } from "@/lib/api";
import { SESSION_COOKIE } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET: a fresh SIWE nonce. */
export const GET = handle(async (req) => {
  const x = await ctx(req);
  if (!hit(x.db, `siwe:ip:${x.ipHash}`, 60, 20)) throw new HoldfastError("rate_limited", "Too many sign-in attempts.", 429);
  return json({ nonce: newNonce(x.db) });
});

/** POST: verify the signed SIWE message and set an HttpOnly session cookie. */
export const POST = handle(async (req) => {
  const x = await ctx(req);
  const b = await body(req, z.object({ message: z.string().max(2000), signature: zHexSig }));
  const host = new URL(req.url).host;
  const address = await verifySiwe(x.cl, x.db, b.message, b.signature, req.headers.get("x-forwarded-host") ?? host);
  const jar = await cookies();
  jar.set(SESSION_COOKIE, sessionToken(x.c.WEBHOOK_SIGNING_SALT + ":session", address), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 8 * 3600,
  });
  return json({ address });
});

export const DELETE = handle(async () => {
  (await cookies()).delete(SESSION_COOKIE);
  return json({ ok: true });
});
