import { finalityNow, kvGet } from "@holdfast/server";
import { ctx, handle, json } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** RPC, keeper heartbeat, relayer balance, finality source. 200 when the app can serve; `ok` says if all is well. */
export const GET = handle(async (req) => {
  const x = await ctx(req);
  let rpc: Record<string, unknown> = { ok: false };
  try {
    const s = await finalityNow(x.cl);
    rpc = { ok: true, head: String(s.head), verified: String(s.consolidatedBlock), headAgeSec: s.headAgeSec, halted: s.halted, degraded: x.cl.rpc.degraded };
  } catch (e) {
    rpc = { ok: false, error: (e as Error).message, degraded: x.cl.rpc.degraded };
  }
  const hb = JSON.parse(kvGet(x.db, "keeper.heartbeat") ?? "null") as { at: number; balanceWei: string | null; keeper?: string | null } | null;
  const bal = async (a?: `0x${string}`) => (a ? (await x.cl.pub.getBalance({ address: a }).catch(() => -1n)).toString() : null);
  const relayerWei = await bal(x.c.relayerAddress);
  const keeperAgo = hb ? Math.round((Date.now() - hb.at) / 1000) : null;
  const low = (w: string | null) => w !== null && BigInt(w) >= 0n && BigInt(w) < 200_000_000_000_000_000n;
  const out = {
    ok: Boolean(rpc.ok) && !rpc.halted && keeperAgo !== null && keeperAgo < 600 && !low(relayerWei),
    chainId: x.c.CHAIN_ID,
    escrow: x.c.ESCROW_ADDRESS,
    finalitySource: x.cl.source.name,
    rpc,
    keeper: hb ? { lastPassSecondsAgo: keeperAgo, address: hb.keeper ?? x.c.keeperAddress ?? null, balanceWei: hb.balanceWei, low: low(hb.balanceWei) } : null,
    relayer: { address: x.c.relayerAddress ?? null, balanceWei: relayerWei, low: low(relayerWei) },
    rpcStats: x.cl.rpc.stats,
    // Which client-IP headers reached the app on this request (presence only, never values), so an operator
    // can confirm TRUSTED_IP_HEADER on a new host. Rate limits key on a salted hash of that header.
    clientIp: {
      trustedHeader: x.c.TRUSTED_IP_HEADER ?? null,
      trustedHeaderPresent: x.c.TRUSTED_IP_HEADER ? req.headers.has(x.c.TRUSTED_IP_HEADER) : null,
      present: ["cf-connecting-ip", "true-client-ip", "x-real-ip", "fly-client-ip"].filter((h) => req.headers.has(h)),
      forwardedForEntries: (req.headers.get("x-forwarded-for") ?? "").split(",").filter((v) => v.trim()).length,
    },
  };
  return json(out);
});
