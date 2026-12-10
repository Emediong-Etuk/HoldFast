import { kvGet } from "@holdfast/server";
import { ctx, handle, json } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** RPC, keeper heartbeat, relayer balance, finality source. 200 when the app can serve; `ok` says if all is well. */
export const GET = handle(async (req) => {
  const x = await ctx(req);
  let rpc: Record<string, unknown> = { ok: false };
  try {
    const s = await x.cl.source.chainStatus();
    rpc = { ok: true, head: s.head.toString(), verified: s.consolidatedBlock.toString(), degraded: x.cl.rpc.degraded };
  } catch (e) {
    rpc = { ok: false, error: (e as Error).message, degraded: x.cl.rpc.degraded };
  }
  const hb = JSON.parse(kvGet(x.db, "keeper.heartbeat") ?? "null") as { at: number; balanceWei: string; keeper?: string | null } | null;
  const bal = async (a?: `0x${string}`) => (a ? (await x.cl.pub.getBalance({ address: a }).catch(() => -1n)).toString() : null);
  const relayerWei = await bal(x.c.relayerAddress);
  const keeperAgo = hb ? Math.round((Date.now() - hb.at) / 1000) : null;
  const low = (w: string | null) => w !== null && BigInt(w) >= 0n && BigInt(w) < 200_000_000_000_000_000n;
  const out = {
    ok: Boolean(rpc.ok) && keeperAgo !== null && keeperAgo < 600 && !low(relayerWei),
    chainId: x.c.CHAIN_ID,
    escrow: x.c.ESCROW_ADDRESS,
    finalitySource: x.cl.source.name,
    rpc,
    keeper: hb ? { lastPassSecondsAgo: keeperAgo, address: hb.keeper ?? x.c.keeperAddress ?? null, balanceWei: hb.balanceWei, low: low(hb.balanceWei) } : null,
    relayer: { address: x.c.relayerAddress ?? null, balanceWei: relayerWei, low: low(relayerWei) },
    rpcStats: x.cl.rpc.stats,
  };
  return json(out);
});
