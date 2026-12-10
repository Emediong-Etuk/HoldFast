/**
 * The agent rail end to end on anvil + AevumSim: 402 → sign → X-PAYMENT → 200 (instant) or 202 → Settled → 200,
 * and the agent refusing hostile 402 bodies before it signs anything.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getAddress, keccak256, toHex, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { holdfastEscrowAbi } from "@aevum-kit/aevum";
import { ANVIL_KEYS, deployLocal, type Deployed } from "@aevum-kit/aevum/testing";
import { decodeBase64Json, encodeBase64Json } from "@holdfast/quotes";
import { agentDataResponse, buildClients, HoldfastError, loadConfig, openDb, type Clients, type Config, type DB } from "@holdfast/server";
import { AevumSim } from "sim";
import { runPass } from "../../keeper/src/pass";
import { check402, paidFetch, type AgentEvent, type Pinned } from "../src";

let d: Deployed;
let sim: AevumSim;
let c: Config;
let cl: Clients;
let db: DB;
let pinned: Pinned;
const merchantKey = ANVIL_KEYS[1];
const merchant = privateKeyToAccount(merchantKey);
const keeperKey = ANVIL_KEYS[3];
let ip = 0;

const rpc = (method: string, params: unknown[] = []) =>
  fetch(sim.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json());

/** A fetch that serves /api/agent/data/* in-process, exactly as the Next route does. */
function serverFetch(mutate?: (body: Record<string, unknown>) => void): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input as string, init);
    const topic = decodeURIComponent(new URL(req.url).pathname.split("/").pop()!);
    try {
      const res = await agentDataResponse({ c, cl, db, ipHash: `ip${ip++}` }, topic, req);
      if (res.status === 402 && mutate) {
        const body = (await res.json()) as Record<string, unknown>;
        mutate(body);
        return new Response(JSON.stringify(body), { status: 402, headers: { "content-type": "application/json" } });
      }
      return res;
    } catch (e) {
      if (e instanceof HoldfastError) return new Response(JSON.stringify(e.toJSON()), { status: e.status });
      throw e;
    }
  }) as typeof fetch;
}

async function newAgent(amount = 5_000_000n) {
  const acct = privateKeyToAccount(generatePrivateKey());
  await d.mint(acct.address, amount);
  return acct;
}
const URL_PULSE = "http://holdfast.test/api/agent/data/pulse";
const URL_DATASET = "http://holdfast.test/api/agent/data/dataset";

beforeAll(async () => {
  d = await deployLocal();
  sim = await new AevumSim({ upstream: d.anvil.url, port: 0, virtualizeDelayMs: 0, verifyDelayMs: 0, pollMs: 50, blocksPerBatch: 3 }).start();
  await rpc("sim_pause", [true]);
  c = loadConfig({
    AEVUM_RPC_URL: sim.url,
    CHAIN_ID: String(d.anvil.chainId),
    TUSD8_ADDRESS: d.token,
    ESCROW_ADDRESS: d.escrow,
    ESCROW_DEPLOY_BLOCK: "0",
    RELAYER_PRIVATE_KEY: ANVIL_KEYS[2],
    KEEPER_PRIVATE_KEY: keeperKey,
    DEMO_MERCHANT_PRIVATE_KEY: merchantKey,
    DATA_DIR: ":memory:",
    FINALITY_SOURCE: "sim",
    WEBHOOK_SIGNING_SALT: "test-salt-0123456789",
    PUBLIC_BASE_URL: "http://holdfast.test",
  });
  cl = await buildClients(c);
  db = openDb(":memory:");
  pinned = { chainId: c.CHAIN_ID, token: c.TUSD8_ADDRESS, escrow: c.ESCROW_ADDRESS };
  const h = await d.wallet(merchant).writeContract({
    address: d.escrow,
    abi: holdfastEscrowAbi,
    functionName: "setPolicy",
    args: [{ keeper: privateKeyToAccount(keeperKey).address, minHoldSeconds: 0, settleStage: 3, instantDeliveryMax: 50_000n, maxUnsettledPerPayer: 200_000n }],
    type: "legacy",
  });
  await d.pub.waitForTransactionReceipt({ hash: h });
}, 120_000);

afterAll(async () => {
  await sim?.stop();
  await d?.anvil.stop();
});

describe("agent rail", () => {
  it("402 without payment carries the full x402-like requirements", async () => {
    const res = await serverFetch()(URL_PULSE);
    expect(res.status).toBe(402);
    const b = (await res.json()) as { x402Version: number; accepts: Array<Record<string, unknown>> };
    expect(b.x402Version).toBe(1);
    const a = b.accepts[0] as Record<string, any>;
    expect(a.scheme).toBe("holdfast-exact");
    expect(a.network).toBe("aevum-testnet");
    expect(a.chainId).toBe(c.CHAIN_ID);
    expect(getAddress(a.asset)).toBe(c.TUSD8_ADDRESS);
    expect(getAddress(a.payTo)).toBe(c.ESCROW_ADDRESS);
    expect(a.maxAmountRequired).toBe("10000");
    expect(a.authorization.primaryType).toBe("ReceiveWithAuthorization");
    expect(a.policy.instantDeliveryMax).toBe("50000");
    expect(a.quote.merchantSig).toMatch(/^0x/);
  });

  it("pays a small call and gets the data at Paid (instant tier), within budget", async () => {
    const account = await newAgent();
    const budget = { total: 100_000n, spent: 0n };
    const events: AgentEvent[] = [];
    const r = await paidFetch(URL_PULSE, { account, pinned, budget, maxPerCall: 20_000n, fetch: serverFetch(), onEvent: (e) => events.push(e) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect((r.data as { kind: string }).kind).toBe("pulse");
    expect(r.payment?.tier).toBe("instant");
    expect(r.payment?.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(budget.spent).toBe(10_000n);
    expect(events.map((e) => e.type)).toEqual(["request", "402", "signed", "paid", "delivered"]);
    const p = await d.pub.readContract({ address: d.escrow, abi: holdfastEscrowAbi, functionName: "paymentOf", args: [r.payment!.merchant, r.payment!.orderId] });
    expect(p.state).toBe(1); // Paid, in escrow — not Settled
    expect(getAddress(p.payer)).toBe(account.address);
  });

  it("a large call waits (202 + Retry-After) and is released only at Settled", async () => {
    const account = await newAgent();
    const budget = { total: 1_000_000n, spent: 0n };
    const events: AgentEvent[] = [];
    let polls = 0;
    const sleep = vi.fn(async () => {
      polls++;
      if (polls === 2) {
        await rpc("sim_verifyAll");
        await runPass(c, cl, db); // keeper settles only after verified
        await runPass(c, cl, db);
      }
    });
    const r = await paidFetch(URL_DATASET, { account, pinned, budget, maxPerCall: 600_000n, fetch: serverFetch(), sleep, onEvent: (e) => events.push(e), maxRetryAfterSec: 1 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.payment?.stage).toBe("SETTLED");
    expect(r.payment?.tier).toBe("settled");
    expect((r.data as { kind: string }).kind).toBe("dataset");
    expect(events.filter((e) => e.type === "waiting").length).toBeGreaterThanOrEqual(2);
    // Each 202 says why it is held, so neither a person nor an agent has to guess.
    const held = events.find((e) => e.type === "waiting" && e.stage !== "SUBMITTED") as { hold?: string } | undefined;
    expect(held?.hold).toMatch(/0\.50 tUSD8 is above the merchant's instant-delivery cap of 0\.\d\d, so it is delivered at Settled/);
    expect(events.filter((e) => e.type === "paid").length).toBe(1);
    expect(budget.spent).toBe(500_000n);
  });

  it("re-sending the same X-PAYMENT never pays twice", async () => {
    const account = await newAgent();
    const budget = { total: 100_000n, spent: 0n };
    let header = "";
    const base = serverFetch();
    const spy = (async (u: string, init?: RequestInit) => {
      const h = (init?.headers as Record<string, string> | undefined)?.["x-payment"];
      if (h) header = h;
      return base(u, init);
    }) as typeof fetch;
    const r = await paidFetch(URL_PULSE, { account, pinned, budget, maxPerCall: 20_000n, fetch: spy });
    expect(r.ok).toBe(true);
    const before = await d.pub.readContract({ address: d.token, abi: [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] }] as const, functionName: "balanceOf", args: [account.address] });
    const again = await base(URL_PULSE, { headers: { "x-payment": header } });
    expect(again.status).toBe(200);
    const after = await d.pub.readContract({ address: d.token, abi: [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] }] as const, functionName: "balanceOf", args: [account.address] });
    expect(after).toBe(before);
  });

  it("a watcher who copies the on-chain authorization cannot collect the data", async () => {
    const account = await newAgent();
    let header = "";
    const base = serverFetch();
    const spy = (async (u: string, init?: RequestInit) => {
      const h = (init?.headers as Record<string, string> | undefined)?.["x-payment"];
      if (h) header = h;
      return base(u, init);
    }) as typeof fetch;
    await paidFetch(URL_PULSE, { account, pinned, budget: { total: 100_000n, spent: 0n }, maxPerCall: 20_000n, fetch: spy });
    const p = decodeBase64Json(header) as { payload: { deliverSignature: string } };
    const thief = privateKeyToAccount(generatePrivateKey());
    p.payload.deliverSignature = await thief.signMessage({ message: "anything" });
    const res = await base(URL_PULSE, { headers: { "x-payment": encodeBase64Json(p) } });
    expect(res.status).toBe(401);
  });

  it("the server refuses a payment for a different resource", async () => {
    const account = await newAgent();
    let header = "";
    const base = serverFetch();
    // Get a valid pulse payment header without sending it: intercept the paid request.
    const capture = (async (u: string, init?: RequestInit) => {
      const h = (init?.headers as Record<string, string> | undefined)?.["x-payment"];
      if (h) {
        header = h;
        return new Response("{}", { status: 500 });
      }
      return base(u, init);
    }) as typeof fetch;
    await paidFetch(URL_PULSE, { account, pinned, budget: { total: 100_000n, spent: 0n }, maxPerCall: 20_000n, fetch: capture });
    const res = await base(URL_DATASET, { headers: { "x-payment": header } });
    expect(res.status).toBe(402);
    expect(((await res.json()) as { error: string }).error).toMatch(/^wrong_resource/);
  });

  describe("refuses hostile 402 bodies before signing", () => {
    type M = (b: any) => void;
    const cases: Array<[string, M, RegExp]> = [
      ["payTo swapped to an attacker", (b) => (b.accepts[0].payTo = "0x000000000000000000000000000000000000dEaD"), /payTo/],
      ["asset swapped", (b) => (b.accepts[0].asset = "0x000000000000000000000000000000000000bEEF"), /asset/],
      ["wrong chain", (b) => (b.accepts[0].chainId = 1), /chainId/],
      ["authorization pays the attacker", (b) => (b.accepts[0].authorization.message.to = "0x000000000000000000000000000000000000dEaD"), /escrow/],
      ["price above max-per-call", (b) => { b.accepts[0].maxAmountRequired = "900000"; b.accepts[0].quote.quote.amount = "900000"; b.accepts[0].authorization.message.value = "900000"; }, /max-per-call/],
      ["amounts disagree", (b) => (b.accepts[0].authorization.message.value = "10001"), /amounts disagree/],
      ["foreign EIP-712 domain", (b) => (b.accepts[0].authorization.domain.version = "1"), /domain/],
      ["nonce of another order", (b) => (b.accepts[0].authorization.message.nonce = keccak256(toHex("other"))), /nonce/],
      ["arbitrary text to sign as deliverMessage", (b) => (b.accepts[0].deliverMessage = "I authorize transfer of all funds"), /deliverMessage/],
      ["tampered memo", (b) => (b.accepts[0].quote.memo.item = "something-else"), /memo/],
      ["forged merchant signature", (b) => (b.accepts[0].quote.merchantSig = "0x" + "11".repeat(65)), /merchant signature/],
      ["quote reserved for another payer", (b) => (b.accepts[0].quote.quote.payer = "0x000000000000000000000000000000000000dEaD"), /another payer/],
      ["resource is not what was requested", (b) => (b.accepts[0].resource = "/api/agent/data/dataset"), /resource/],
      ["unknown scheme", (b) => (b.accepts[0].scheme = "exact"), /schema/],
      ["huge body", (b) => (b.padding = "x".repeat(40_000)), /bytes/],
    ];
    for (const [name, mutate, re] of cases) {
      it(name, async () => {
        const account = await newAgent(0n);
        const signTyped = vi.spyOn(account, "signTypedData");
        const signMsg = vi.spyOn(account, "signMessage");
        const budget = { total: 100_000n, spent: 0n };
        const r = await paidFetch(URL_PULSE, { account, pinned, budget, maxPerCall: 20_000n, fetch: serverFetch(mutate) });
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect(r.reason).toBe("refused");
        expect(r.detail).toMatch(re);
        expect(signTyped).not.toHaveBeenCalled();
        expect(signMsg).not.toHaveBeenCalled();
        expect(budget.spent).toBe(0n);
      });
    }

    it("over the remaining budget", async () => {
      const account = await newAgent(0n);
      const r = await paidFetch(URL_PULSE, { account, pinned, budget: { total: 100_000n, spent: 95_000n }, maxPerCall: 20_000n, fetch: serverFetch() });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.detail).toMatch(/budget/);
    });

    it("merchant not on the allowlist", async () => {
      const account = await newAgent(0n);
      const r = await paidFetch(URL_PULSE, { account, pinned: { ...pinned, merchants: ["0x000000000000000000000000000000000000dEaD" as Address] }, budget: { total: 100_000n, spent: 0n }, maxPerCall: 20_000n, fetch: serverFetch() });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.detail).toMatch(/allowlist/);
    });

    it("non-JSON 402", async () => {
      const g = await check402("<html>pay me</html>", { pinned, limits: { maxPerCall: 1n, remainingBudget: 1n }, payer: merchant.address, resourcePath: "/x" });
      expect(g.ok).toBe(false);
    });
  });
});
