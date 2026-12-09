import { privateKeyToAccount } from "viem/accounts";
import { z } from "zod";
import { paidFetch, type AgentEvent } from "@holdfast/agent";
import { agentDataResponse, dailyAdd, HoldfastError, hit } from "@holdfast/server";
import { body, ctx, handle } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const Body = z.object({ topic: z.enum(["pulse", "dataset"]).default("pulse"), calls: z.number().int().min(1).max(3).default(3) });

/**
 * Runs the demo agent (server-held AGENT key, small balance) through the real 402 rail and streams each
 * step as NDJSON. Same code as `pnpm agent run`; payments are real tUSD8 on Aevum.
 */
export const POST = handle(async (req) => {
  const x = await ctx(req);
  const b = await body(req, Body);
  if (!x.c.AGENT_PRIVATE_KEY) throw new HoldfastError("agent_offline", "The demo agent is not configured on this server.", 503, "Run it yourself: pnpm agent run.");
  if (!hit(x.db, `agentrun:ip:${x.ipHash}`, 120, 1)) throw new HoldfastError("rate_limited", "One agent run per two minutes per visitor.", 429);
  if (!dailyAdd(x.db, "agent.runs", 1n, 60n)) throw new HoldfastError("daily_cap", "The demo agent reached today's run cap.", 503, "Run it yourself: pnpm agent run.");
  const account = privateKeyToAccount(x.c.AGENT_PRIVATE_KEY);
  const pinned = { chainId: x.c.CHAIN_ID, token: x.c.TUSD8_ADDRESS, escrow: x.c.ESCROW_ADDRESS, merchants: x.c.demoMerchantAddress ? [x.c.demoMerchantAddress] : [] };
  const budget = { total: b.topic === "dataset" ? 600_000n : 50_000n, spent: 0n };
  const maxPerCall = b.topic === "dataset" ? 500_000n : 20_000n;
  const origin = new URL(req.url).origin;
  const inProcess = (async (input: string | URL | Request, init?: RequestInit) => {
    const r = new Request(input as string, init);
    try {
      return await agentDataResponse({ ...x, ipHash: "agent-run:" + x.ipHash }, b.topic, r);
    } catch (e) {
      if (e instanceof HoldfastError) return new Response(JSON.stringify(e.toJSON()), { status: e.status });
      throw e;
    }
  }) as typeof fetch;

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(ctl) {
      const send = (o: unknown) => ctl.enqueue(enc.encode(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) + "\n"));
      send({ type: "start", agent: account.address, topic: b.topic, calls: b.calls, budget: budget.total, maxPerCall });
      try {
        for (let i = 1; i <= (b.topic === "dataset" ? 1 : b.calls); i++) {
          send({ type: "call", n: i });
          const r = await paidFetch(`${origin}/api/agent/data/${b.topic}`, {
            account,
            pinned,
            budget,
            maxPerCall,
            fetch: inProcess,
            maxWaitMs: 240_000,
            maxRetryAfterSec: 30,
            onEvent: (e: AgentEvent) => send(e),
          });
          send(r.ok ? { type: "result", ok: true, preview: JSON.stringify(r.data).slice(0, 400), payment: r.payment } : { type: "result", ok: false, reason: r.reason, detail: r.detail, payment: r.payment ?? null });
          if (!r.ok) break;
        }
      } catch (e) {
        send({ type: "error", message: (e as Error).message });
      }
      send({ type: "end", spent: budget.spent });
      ctl.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store", "x-accel-buffering": "no" } });
});
