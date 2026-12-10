/**
 * Keeper integration on anvil (Shanghai) + AevumSim: pay → stages → settle, grouping, concurrent keepers,
 * restart, chaos rollback → identical re-submission → settled exactly once, cancel-in-window, RPC faults,
 * webhook retries, --once mode.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { parseEventLogs, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { holdfastEscrowAbi } from "@aevum-kit/aevum";
import { ANVIL_KEYS, ROOT, artifact, deployLocal, type Deployed } from "@aevum-kit/aevum/testing";
import { authorizationFor, authorizationNonce, receiveAuthTypedData, tusd8Domain, type SignedQuote } from "@holdfast/quotes";
import {
  addEndpoint,
  buildClients,
  getPayment,
  loadConfig,
  openDb,
  relayPay,
  signDemoQuote,
  PRODUCTS,
  type Clients,
  type Config,
  type DB,
} from "@holdfast/server";
import { AevumSim } from "sim";
import { runPass } from "../src/pass";

let d: Deployed;
let sim: AevumSim;
let c: Config;
let cl: Clients;
let db: DB;
const merchantKey = ANVIL_KEYS[1];
const relayerKey = ANVIL_KEYS[2];
const keeperKey = ANVIL_KEYS[3];
const merchant = privateKeyToAccount(merchantKey);
const keeperAddr = privateKeyToAccount(keeperKey).address;
let ipCounter = 0;

const rpc = (method: string, params: unknown[] = []) =>
  fetch(sim.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then(
    (r) => r.json() as Promise<{ result: unknown; error?: unknown }>,
  );
const head = async () => Number(BigInt((await rpc("eth_blockNumber")).result as string));
const verifyAll = () => rpc("sim_verifyAll");

async function newBuyer(amount = 10_000_000n) {
  const acct = privateKeyToAccount(generatePrivateKey());
  await d.mint(acct.address, amount);
  return acct;
}

async function payGasless(buyer: ReturnType<typeof privateKeyToAccount>, productIdx = 0): Promise<{ sq: SignedQuote; txHash: Hex; sig: Hex; validBefore: bigint }> {
  const sq = await signDemoQuote(c, PRODUCTS[productIdx]);
  const validBefore = BigInt(Math.floor(Date.now() / 1000) + 6 * 3600);
  const auth = authorizationFor(c.ESCROW_ADDRESS, sq.quote, buyer.address, validBefore);
  const sig = await buyer.signTypedData(receiveAuthTypedData(c.CHAIN_ID, c.TUSD8_ADDRESS, auth));
  const r = await relayPay(c, cl, db, sq, { from: buyer.address, validAfter: 0n, validBefore, signature: sig }, { ipHash: `ip${ipCounter++}` });
  await d.pub.waitForTransactionReceipt({ hash: r.txHash });
  return { sq, txHash: r.txHash, sig, validBefore };
}

async function settledEvents(orderId: Hex) {
  const logs = await d.pub.getLogs({ address: c.ESCROW_ADDRESS, fromBlock: 0n, toBlock: "latest" });
  return parseEventLogs({ abi: holdfastEscrowAbi, logs, eventName: "Settled" }).filter((l) => l.args.orderId === orderId);
}

beforeAll(async () => {
  d = await deployLocal();
  sim = await new AevumSim({ upstream: d.anvil.url, port: 0, virtualizeDelayMs: 0, verifyDelayMs: 0, pollMs: 50, blocksPerBatch: 3 }).start();
  await rpc("sim_pause", [true]); // finality only moves when a test says so
  c = loadConfig({
    AEVUM_RPC_URL: sim.url,
    CHAIN_ID: String(d.anvil.chainId),
    TUSD8_ADDRESS: d.token,
    ESCROW_ADDRESS: d.escrow,
    ESCROW_DEPLOY_BLOCK: "0",
    RELAYER_PRIVATE_KEY: relayerKey,
    KEEPER_PRIVATE_KEY: keeperKey,
    DEMO_MERCHANT_PRIVATE_KEY: merchantKey,
    DATA_DIR: ":memory:",
    FINALITY_SOURCE: "sim",
    WEBHOOK_SIGNING_SALT: "test-salt-0123456789",
  });
  cl = await buildClients(c);
  db = openDb(":memory:");
  // Merchant names our keeper (no hold for tests).
  const mw = d.wallet(merchant);
  const h = await mw.writeContract({
    address: d.escrow,
    abi: holdfastEscrowAbi,
    functionName: "setPolicy",
    args: [{ keeper: keeperAddr, minHoldSeconds: 0, settleStage: 3, instantDeliveryMax: 50_000n, maxUnsettledPerPayer: 200_000n }],
    type: "legacy",
  });
  await d.pub.waitForTransactionReceipt({ hash: h });
}, 120_000);

afterAll(async () => {
  await sim?.stop();
  await d?.anvil.stop();
});

describe("keeper", () => {
  it("pay → stages advance → settle (only after verified)", async () => {
    const buyer = await newBuyer();
    const { sq, txHash } = await payGasless(buyer);
    let r = await runPass(c, cl, db);
    expect(r.errors).toEqual([]);
    let row = getPayment(db, sq.quote.merchant, sq.quote.orderId)!;
    expect(row.paidTx).toBe(txHash.toLowerCase());
    expect(["PAID", "BATCHED"]).toContain(row.stage);
    expect(r.settled).toEqual([]); // not verified: never settle
    await verifyAll();
    r = await runPass(c, cl, db);
    expect(r.settled.length).toBe(1);
    expect(r.settled[0].orderIds).toContain(sq.quote.orderId);
    await runPass(c, cl, db);
    row = getPayment(db, sq.quote.merchant, sq.quote.orderId)!;
    expect(row.state).toBe("Settled");
    expect(row.stage).toBe("SETTLED");
    expect(BigInt(row.verifiedBatch!)).toBeGreaterThan(0n);
    const times = JSON.parse(row.stageTimes);
    for (const st of ["PAID", "BATCHED", "VIRTUALIZED", "VERIFIED", "SETTLED"]) expect(times[st]).toBeTypeOf("number");
    expect((await settledEvents(sq.quote.orderId)).length).toBe(1);
  });

  it("groups due orders per merchant into one settleMany", async () => {
    const buyer = await newBuyer();
    const ids: Hex[] = [];
    for (let i = 0; i < 3; i++) ids.push((await payGasless(buyer)).sq.quote.orderId);
    await runPass(c, cl, db);
    await verifyAll();
    const r = await runPass(c, cl, db);
    expect(r.settled.length).toBe(1);
    expect(new Set(r.settled[0].orderIds)).toEqual(new Set(ids));
  });

  it("two keepers at once never double-settle", async () => {
    const buyer = await newBuyer();
    const ids: Hex[] = [];
    for (let i = 0; i < 2; i++) ids.push((await payGasless(buyer)).sq.quote.orderId);
    await runPass(c, cl, db);
    await verifyAll();
    const cl2 = await buildClients(c); // second keeper process, same key
    const db2 = openDb(":memory:"); // (same in-memory handle: shared index, as two processes on one volume)
    await Promise.all([runPass(c, cl, db), runPass(c, cl2, db2)]);
    for (const id of ids) expect((await settledEvents(id)).length).toBe(1);
  });

  it("restart mid-flight: a fresh process (new engine, lost DB) finishes the work from chain", async () => {
    const buyer = await newBuyer();
    const { sq } = await payGasless(buyer);
    await runPass(c, cl, db); // indexed, not settled
    await verifyAll();
    // "kill" the keeper: brand-new clients and an empty database (everything rebuilds from chain)
    const freshCl = await buildClients(c);
    const freshDb = openDb(`:memory:`);
    freshDb.$client.exec("DELETE FROM payments; DELETE FROM kv;");
    const r = await runPass(c, freshCl, freshDb);
    expect(r.settled.flatMap((s) => s.orderIds)).toContain(sq.quote.orderId);
    expect((await settledEvents(sq.quote.orderId)).length).toBe(1);
  });

  it("CHAOS: rollback after payment → REORGED → identical authorization re-submitted → Paid again → settled exactly once", async () => {
    const buyer = await newBuyer();
    const snap = (await rpc("evm_snapshot")).result as string;
    const { sq, txHash, sig } = await payGasless(buyer);
    await runPass(c, cl, db);
    expect(getPayment(db, sq.quote.merchant, sq.quote.orderId)!.state).toBe("Paid");
    // The rollback: the block with the payment disappears (it was never verified).
    await rpc("evm_revert", [snap]);
    await rpc("anvil_mine", ["0x3"]);
    const p0 = await d.pub.readContract({ address: d.escrow, abi: holdfastEscrowAbi, functionName: "paymentOf", args: [sq.quote.merchant, sq.quote.orderId] });
    expect(p0.state).toBe(0);
    // First look after the rollback: one observation is not proof (Aevum's RPC pool has lagging nodes).
    const r0 = await runPass(c, cl, db);
    expect(r0.resubmitted.map((x) => x.orderId)).not.toContain(sq.quote.orderId);
    // Second consecutive observation confirms the reorg.
    const r1 = await runPass(c, cl, db);
    expect(r1.errors).toEqual([]);
    // indexer saw the Paid vanish; watchtower re-submitted the same signed authorization
    expect(r1.resubmitted.map((x) => x.orderId)).toContain(sq.quote.orderId);
    const resubTx = r1.resubmitted.find((x) => x.orderId === sq.quote.orderId)!.txHash as Hex;
    expect(resubTx).not.toBe(txHash);
    const tx = await d.pub.getTransaction({ hash: resubTx });
    expect(tx.input.includes(sig.slice(2, 66))).toBe(true); // same r value: identical signature
    await d.pub.waitForTransactionReceipt({ hash: resubTx });
    await runPass(c, cl, db);
    expect(getPayment(db, sq.quote.merchant, sq.quote.orderId)!.state).toBe("Paid");
    await verifyAll();
    await runPass(c, cl, db);
    await runPass(c, cl, db);
    expect((await settledEvents(sq.quote.orderId)).length).toBe(1);
    const log = db.$client.prepare("SELECT action FROM keeper_log WHERE action LIKE 'watchtower%' OR action LIKE 'reorg%'").all() as Array<{ action: string }>;
    expect(log.map((l) => l.action)).toEqual(expect.arrayContaining(["reorg.detected", "watchtower.resubmit"]));
  });

  it("payer cancels the authorization inside the rollback window → flagged and counted against exposure", async () => {
    const buyer = await newBuyer();
    const snap = (await rpc("evm_snapshot")).result as string;
    const { sq } = await payGasless(buyer);
    await runPass(c, cl, db);
    await rpc("evm_revert", [snap]);
    await rpc("anvil_mine", ["0x2"]);
    // payer front-runs the watchtower with cancelAuthorization
    const nonce = authorizationNonce(c.ESCROW_ADDRESS, sq.quote.merchant, sq.quote.orderId);
    const cancelSig = await buyer.signTypedData({
      domain: tusd8Domain(c.CHAIN_ID, c.TUSD8_ADDRESS),
      types: { CancelAuthorization: [{ name: "authorizer", type: "address" }, { name: "nonce", type: "bytes32" }] },
      primaryType: "CancelAuthorization",
      message: { authorizer: buyer.address, nonce },
    });
    const { parseSignature } = await import("viem");
    const { v, r, s } = parseSignature(cancelSig);
    const w = d.wallet(privateKeyToAccount(ANVIL_KEYS[5]));
    const cancelAbi = [{ type: "function", name: "cancelAuthorization", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "bytes32" }, { type: "uint8" }, { type: "bytes32" }, { type: "bytes32" }], outputs: [] }] as const;
    void artifact;
    const h = await w.writeContract({ address: d.token, abi: cancelAbi, functionName: "cancelAuthorization", args: [buyer.address, nonce, Number(v), r, s], type: "legacy" });
    await d.pub.waitForTransactionReceipt({ hash: h });
    await runPass(c, cl, db); // first observation: held, not yet a confirmed reorg
    const res = await runPass(c, cl, db);
    expect(res.resubmitted.map((x) => x.orderId)).not.toContain(sq.quote.orderId);
    const row = db.$client.prepare("SELECT status FROM authorizations WHERE order_id = ?").get(sq.quote.orderId) as { status: string };
    expect(row.status).toBe("cancelled");
    const { knownLoss } = await import("@holdfast/server");
    expect(knownLoss(db, sq.quote.merchant, buyer.address)).toBe(sq.quote.amount);
  });

  it("20% injected RPC errors never produce a wrong stage", async () => {
    const buyer = await newBuyer();
    const { sq } = await payGasless(buyer);
    await rpc("sim_setErrorRate", [0.2]);
    for (let i = 0; i < 8; i++) {
      await runPass(c, cl, db).catch(() => null);
      const row = getPayment(db, sq.quote.merchant, sq.quote.orderId);
      if (row) expect(["PAID", "BATCHED"]).toContain(row.stage); // never VERIFIED/SETTLED before the sim verifies
    }
    await rpc("sim_setErrorRate", [0]);
    await verifyAll();
    for (let i = 0; i < 3; i++) await runPass(c, cl, db);
    expect(getPayment(db, sq.quote.merchant, sq.quote.orderId)!.state).toBe("Settled");
  });

  it("a failing webhook endpoint gets retried with backoff, then delivered", async () => {
    const ep = addEndpoint(db, merchant.address, "https://hooks.example.com/holdfast");
    let calls = 0;
    const seen: Array<Record<string, string>> = [];
    const post = async (_u: string, _b: string, h: Record<string, string>) => {
      calls++;
      seen.push(h);
      return { status: calls < 3 ? 500 : 200 };
    };
    const buyer = await newBuyer();
    await payGasless(buyer);
    let t = Date.now();
    await runPass(c, cl, db, { post, now: () => t });
    expect(calls).toBeGreaterThanOrEqual(1);
    t += 15_000;
    await runPass(c, cl, db, { post, now: () => t });
    t += 25_000;
    await runPass(c, cl, db, { post, now: () => t });
    const rows = db.$client.prepare("SELECT status, attempts FROM webhook_deliveries WHERE endpoint_id = ? AND type='payment.paid'").all(ep.id) as Array<{ status: string; attempts: number }>;
    expect(rows.some((r) => r.status === "delivered" && r.attempts >= 3)).toBe(true);
    expect(seen[0]["Holdfast-Signature"]).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(seen[0]["Holdfast-Event-Id"]).toBeTruthy();
  });

  it("--once mode runs a single pass and exits 0", async () => {
    // async spawn: the sim server lives in this process and must keep answering
    const child = spawn("npx", ["tsx", "keeper/src/main.ts", "--once"], {
      cwd: ROOT,
      env: {
        ...process.env,
        AEVUM_RPC_URL: sim.url,
        CHAIN_ID: String(d.anvil.chainId),
        TUSD8_ADDRESS: d.token,
        ESCROW_ADDRESS: d.escrow,
        ESCROW_DEPLOY_BLOCK: "0",
        KEEPER_PRIVATE_KEY: keeperKey,
        DATA_DIR: `${ROOT}/data/test-once`,
        FINALITY_SOURCE: "sim",
        LOG_LEVEL: "warn",
      },
    });
    let out = "";
    child.stdout.on("data", (b) => (out += b));
    child.stderr.on("data", (b) => (out += b));
    const code = await new Promise<number | null>((r) => child.on("exit", r));
    expect(code, out).toBe(0);
  }, 120_000);

  it("head is reachable (sanity)", async () => {
    expect(await head()).toBeGreaterThan(0);
    expect(merchant.address as Address).toBeTruthy();
  });
});
