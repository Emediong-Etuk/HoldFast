import { ctx, handle, json } from "@/lib/api";
import { sessionMerchant } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Who is signed in, if anyone. Always 200, so the console can ask before it calls the signed-in routes. */
export const GET = handle(async (req) => {
  const x = await ctx(req);
  return json({ address: await sessionMerchant(x.c) });
});
