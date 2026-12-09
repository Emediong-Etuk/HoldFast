import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startAnvil, type Anvil } from "@aevum-kit/aevum/testing";
import { CdkRpcSource, FinalityEngine, RpcClient } from "@holdfast/finality";
import { AevumSim } from "../src/sim";

let anvil: Anvil;
let sim: AevumSim;
beforeAll(async () => {
  anvil = await startAnvil();
  sim = await new AevumSim({ upstream: anvil.url, port: 0, virtualizeDelayMs: 200, verifyDelayMs: 600, pollMs: 50, blocksPerBatch: 2 }).start();
});
afterAll(async () => {
  await sim.stop();
  await anvil.stop();
});

const call = async (url: string, method: string, params: unknown[] = []) => {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  return ((await r.json()) as { result: unknown }).result;
};

describe("AevumSim", () => {
  it("answers zkevm_* and moves blocks through the pipeline over time", async () => {
    await call(sim.url, "anvil_mine", ["0x3"]);
    const rpc = new RpcClient({ url: sim.url, retries: 0 });
    const engine = new FinalityEngine({ source: new CdkRpcSource(rpc, "sim"), rpc });
    const f0 = await engine.getBlockFinality(3n);
    expect(["BATCHED"]).toContain(f0.stage);
    await new Promise((r) => setTimeout(r, 1200));
    await call(sim.url, "anvil_mine", ["0x2"]);
    await new Promise((r) => setTimeout(r, 200));
    const f1 = await engine.getBlockFinality(3n);
    expect(f1.stage).toBe("VERIFIED");
    expect(await call(sim.url, "zkevm_isBlockConsolidated", ["0x3"])).toBe(true);
    const fin = (await call(sim.url, "eth_getBlockByNumber", ["finalized", false])) as { number: string };
    expect(Number(BigInt(fin.number))).toBeGreaterThanOrEqual(3);
  });

  it("proxies normal calls and supports batches", async () => {
    const r = await fetch(sim.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify([
        { jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] },
        { jsonrpc: "2.0", id: 2, method: "zkevm_batchNumber", params: [] },
      ]),
    });
    const j = (await r.json()) as Array<{ result: string }>;
    expect(j[0].result).toBe("0x7a69");
    expect(j[1].result).toMatch(/^0x/);
  });

  it("injects errors on finality methods only", async () => {
    await call(sim.url, "sim_setErrorRate", [1]);
    const r = await fetch(sim.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "zkevm_batchNumber", params: [] }) });
    expect(((await r.json()) as { error?: unknown }).error).toBeDefined();
    expect(await call(sim.url, "eth_chainId")).toBe("0x7a69");
    await call(sim.url, "sim_setErrorRate", [0]);
  });

  it("clamps frontier after an upstream rollback; pause stops progress", async () => {
    await call(sim.url, "sim_pause", [true]);
    await call(sim.url, "anvil_mine", ["0x4"]);
    const head = Number(BigInt((await call(sim.url, "eth_blockNumber")) as string));
    await new Promise((r) => setTimeout(r, 900));
    expect(Number(BigInt((await call(sim.url, "zkevm_consolidatedBlockNumber")) as string))).toBeLessThan(head);
    await call(sim.url, "anvil_rollback", [2]);
    expect(sim.head).toBe(head - 2);
    await call(sim.url, "sim_verifyAll");
    expect(sim.verifiedBlock).toBe(sim.head);
    await call(sim.url, "sim_pause", [false]);
  });
});
