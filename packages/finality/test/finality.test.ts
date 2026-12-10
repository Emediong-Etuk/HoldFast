import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  CdkRpcSource,
  FinalityEngine,
  FinalizedTagSource,
  RpcClient,
  RpcDegradedError,
  SimSource,
  computeStats,
  detectSource,
  etaToVerifiedSec,
  stageRank,
  FinalityReorgError,
  type ChainSample,
} from "../src";
import { FakeChain } from "./fakeChain";

const TX = "0x" + "11".repeat(32);

function setup(sourceKind: "cdk" | "tag" = "cdk") {
  const chain = new FakeChain();
  const rpc = new RpcClient({ url: "http://fake", fetch: chain.fetch, retries: 0, baseBackoffMs: 1 });
  const source = sourceKind === "cdk" ? new CdkRpcSource(rpc) : new FinalizedTagSource(rpc);
  const engine = new FinalityEngine({ source, rpc });
  return { chain, rpc, source, engine };
}

describe("CDK source stages (table)", () => {
  const cases: Array<{ name: string; virt: number; ver: number; expect: string }> = [
    { name: "fresh block, sequenced batch", virt: 0, ver: 0, expect: "BATCHED" },
    { name: "virtualized not verified", virt: 25, ver: 0, expect: "VIRTUALIZED" },
    { name: "verified", virt: 25, ver: 25, expect: "VERIFIED" },
    { name: "verified frontier just below", virt: 25, ver: 20, expect: "VIRTUALIZED" },
  ];
  for (const c of cases) {
    it(c.name, async () => {
      const { chain, engine } = setup();
      chain.mine(20);
      chain.include(TX); // block 21
      chain.mine(5); // head 26
      chain.virtualized = c.virt;
      chain.verified = c.ver;
      const f = await engine.getFinality(TX);
      expect(f.stage).toBe(c.expect);
      expect(f.block).toBe(21n);
      expect(f.evidence.length).toBeGreaterThan(3);
      for (const e of f.evidence) {
        expect(e).toHaveProperty("method");
        expect(e).toHaveProperty("params");
        expect(e).toHaveProperty("result");
        expect(typeof e.at).toBe("string");
      }
    });
  }

  it("PENDING with no receipt; DROPPED after timeout once submitted", async () => {
    let now = 1_000;
    const chain = new FakeChain();
    const rpc = new RpcClient({ url: "x", fetch: chain.fetch, retries: 0 });
    const engine = new FinalityEngine({ source: new CdkRpcSource(rpc), rpc, dropAfterMs: 500, now: () => now });
    expect((await engine.getFinality(TX)).stage).toBe("PENDING");
    engine.markSubmitted(TX);
    now += 600;
    expect((await engine.getFinality(TX)).stage).toBe("DROPPED");
  });

  it("blocksBehind / secondsBehind", async () => {
    const { chain, engine } = setup();
    chain.mine(30);
    chain.verified = 10;
    chain.virtualized = 10;
    chain.include(TX); // 31
    const f = await engine.getFinality(TX);
    expect(f.blocksBehind).toBe(21n);
    expect(f.secondsBehind).toBe(21);
    expect(f.consolidatedBlock).toBe(10n);
  });

  it("marks reverted transactions", async () => {
    const { chain, engine } = setup();
    chain.include(TX, "0x0");
    expect((await engine.getFinality(TX)).reverted).toBe(true);
  });
});

describe("finalized-tag source", () => {
  it("jumps PAID -> VERIFIED with the tag", async () => {
    const { chain, engine } = setup("tag");
    chain.mine(5);
    chain.include(TX); // 6
    chain.mine(4);
    expect((await engine.getFinality(TX)).stage).toBe("PAID");
    chain.verified = 6;
    expect((await engine.getFinality(TX)).stage).toBe("VERIFIED");
  });
});

describe("reorg detection", () => {
  it("receipt vanishes -> REORGED; re-included -> restarts from PAID", async () => {
    const { chain, engine } = setup();
    chain.mine(10);
    chain.include(TX); // 11
    chain.mine(2);
    chain.virtualized = 12;
    expect((await engine.getFinality(TX)).stage).toBe("VIRTUALIZED");
    chain.rollback(10);
    chain.remine(3);
    // One observation is not proof: hold the last stage, flagged degraded.
    const first = await engine.getFinality(TX);
    expect(first.stage).toBe("VIRTUALIZED");
    expect(first.degraded).toBe(true);
    const r = await engine.getFinality(TX);
    expect(r.stage).toBe("REORGED");
    // watchtower re-submits; included again at a new height
    chain.include(TX);
    const again = await engine.getFinality(TX);
    expect(["PAID", "BATCHED"]).toContain(again.stage);
    expect(again.block).toBe(14n);
  });

  it("block hash changed at first-seen height -> REORGED even if node still serves stale receipt", async () => {
    const { chain, engine } = setup();
    chain.mine(3);
    chain.include(TX); // 4
    await engine.getFinality(TX);
    // Replace block 4 but keep the stale receipt (lagging node)
    const stale = chain.receipts.get(TX)!;
    chain.rollback(3);
    chain.remine(2);
    chain.receipts.set(TX, stale);
    expect((await engine.getFinality(TX)).stage).not.toBe("REORGED");
    expect((await engine.getFinality(TX)).stage).toBe("REORGED");
  });

  it("a lagging node (head below the paid block, no receipt) never reports REORGED", async () => {
    const { chain, engine } = setup();
    chain.mine(10);
    chain.include(TX); // 11
    chain.mine(2);
    chain.virtualized = 13;
    expect((await engine.getFinality(TX)).stage).toBe("VIRTUALIZED");
    // Simulate a pool node that is 5 blocks behind: no block 11, no receipt, head 8.
    const saved = { head: chain.head, blocks: new Map(chain.blocks), receipts: new Map(chain.receipts), virtualized: chain.virtualized };
    chain.rollback(8);
    for (let i = 0; i < 5; i++) {
      const f = await engine.getFinality(TX);
      expect(f.stage).toBe("VIRTUALIZED");
      expect(f.degraded).toBe(true);
    }
    // The pool answers from an up-to-date node again: nothing happened.
    chain.head = saved.head;
    chain.blocks = saved.blocks;
    chain.receipts = saved.receipts;
    chain.virtualized = saved.virtualized;
    const back = await engine.getFinality(TX);
    expect(back.stage).toBe("VIRTUALIZED");
    expect(back.degraded).toBe(false);
  });

  it("waitFor rejects with FinalityReorgError", async () => {
    const { chain, engine } = setup();
    chain.include(TX);
    await engine.getFinality(TX);
    chain.rollback(0);
    chain.remine(3); // the chain moves on past the rolled-back block
    await expect(engine.waitFor(TX, "VERIFIED", { pollMs: 1, timeoutMs: 1000 })).rejects.toBeInstanceOf(FinalityReorgError);
  });

  it("waitFor resolves when verified", async () => {
    const { chain, engine } = setup();
    chain.include(TX);
    setTimeout(() => {
      chain.virtualized = chain.head;
      chain.verified = chain.head;
    }, 30);
    const f = await engine.waitFor(TX, "VERIFIED", { pollMs: 5, timeoutMs: 5000 });
    expect(f.stage).toBe("VERIFIED");
  });
});

describe("faulty sources never advance a stage", () => {
  it("inconsistent frontier (consolidated > head) is rejected", async () => {
    const { chain, engine } = setup();
    chain.include(TX);
    chain.verified = 50; // impossible: above head
    const f = await engine.getFinality(TX);
    expect(f.stage).toBe("PAID");
    expect(f.degraded).toBe(true);
  });

  it("numbers going backwards hold the last confirmed stage", async () => {
    const { chain, engine } = setup();
    chain.mine(5);
    chain.include(TX);
    chain.virtualized = chain.head;
    chain.verified = chain.head;
    expect((await engine.getFinality(TX)).stage).toBe("VERIFIED");
    chain.verified = 0; // a lagging/faulty node
    chain.virtualized = 0;
    const f = await engine.getFinality(TX);
    expect(f.stage).toBe("VERIFIED");
    expect(f.degraded).toBe(true);
  });

  it("RPC 503 -> degraded, held", async () => {
    const { chain, engine } = setup();
    chain.include(TX);
    await engine.getFinality(TX);
    chain.failNext = 100;
    const f = await engine.getFinality(TX);
    expect(f.degraded).toBe(true);
    expect(stageRank(f.stage)).toBeGreaterThanOrEqual(stageRank("PAID"));
  });

  it("circuit breaker opens and fails fast", async () => {
    const chain = new FakeChain();
    chain.failNext = 1000;
    const rpc = new RpcClient({ url: "x", fetch: chain.fetch, retries: 0, breakerThreshold: 2, breakerCooldownMs: 60_000 });
    await expect(rpc.request("eth_blockNumber")).rejects.toThrow();
    await expect(rpc.request("eth_blockNumber")).rejects.toThrow();
    expect(rpc.degraded).toBe(true);
    await expect(rpc.request("eth_blockNumber")).rejects.toBeInstanceOf(RpcDegradedError);
  });

  it("property: with random faults, stages are monotonic unless REORGED", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({ adv: fc.integer({ min: 0, max: 3 }), fault: fc.constantFrom("none", "fail", "backwards", "garbage") }), {
          minLength: 3,
          maxLength: 25,
        }),
        async (steps) => {
          const { chain, engine } = setup();
          chain.include(TX);
          let truth = 0; // true verified frontier, monotone
          let last = -1;
          for (const s of steps) {
            chain.mine(s.adv);
            truth = Math.min(chain.head, truth + s.adv);
            chain.virtualized = Math.min(chain.head, truth + 1);
            chain.verified = truth;
            if (s.fault === "fail") chain.failNext = 1;
            if (s.fault === "backwards") {
              chain.verified = 0;
              chain.virtualized = 0;
            }
            if (s.fault === "garbage") chain.verified = chain.head + 100;
            const f = await engine.getFinality(TX);
            const r = stageRank(f.stage);
            expect(r).toBeGreaterThanOrEqual(last);
            // never claims VERIFIED unless truly verified at some point
            if (f.stage === "VERIFIED") expect(truth).toBeGreaterThanOrEqual(1);
            last = Math.max(last, r);
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});

describe("SimSource", () => {
  it("is controllable and injects faults", async () => {
    const sim = new SimSource({ head: 100n, verifiedBlock: 50n, virtualizedBlock: 80n });
    expect((await sim.blockStatus(40n)).verified).toBe(true);
    expect((await sim.blockStatus(70n)).virtualized).toBe(true);
    expect((await sim.blockStatus(90n)).virtualized).toBe(false);
    sim.set({ errorRate: 1 });
    await expect(sim.chainStatus()).rejects.toThrow();
  });
});

describe("detectSource", () => {
  it("prefers cdk", async () => {
    const chain = new FakeChain();
    const rpc = new RpcClient({ url: "x", fetch: chain.fetch, retries: 0 });
    expect((await detectSource(rpc)).name).toBe("cdk");
  });
});

describe("stats", () => {
  it("computes lag and time-to-verified", () => {
    const samples: ChainSample[] = [];
    for (let i = 0; i < 100; i++) {
      // head advances 10 blocks / 10 s; verified jumps by 600 every 60 samples
      const head = 1000 + i * 10;
      const cons = 400 + Math.floor(i / 60) * 600;
      samples.push({ t: 1_000_000_000 + i * 10_000, head, batch: head / 10, virtualBatch: head / 10 - 5, verifiedBatch: cons / 10, consolidatedBlock: cons, headTs: 1_000_000 + i * 10, consolidatedTs: 1_000_000 + i * 10 - (head - cons) });
    }
    const st = computeStats(samples, 3_600_000, 1_000_000_000 + 100 * 10_000);
    expect(st.samples).toBe(100);
    expect(st.lagBlocks.p50).toBeGreaterThan(0);
    expect(st.timeToVerifiedSec.n).toBeGreaterThan(0);
    expect(st.avgBlockTimeSec).toBeCloseTo(1, 5);
    expect(etaToVerifiedSec(0, st, 10)).toBeGreaterThanOrEqual(0);
  });
});
