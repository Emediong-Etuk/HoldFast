/**
 * pnpm smoke:testnet [--url https://holdfast…] [--product pulse] [--wait-settle] [--agent]
 * Drives a running Holdfast over HTTP exactly as a visitor does: fresh burner → drip → quote → sign EIP-3009
 * locally → relay → follow the ladder → collect (policy) → optionally wait for Settled. With --agent, also
 * runs one 402 call with AGENT_PRIVATE_KEY. Writes evidence/smoke-<timestamp>.json; exits non-zero on failure.
 */
import { createPublicClient, erc20Abi, http, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { authorizationFor, deliverMessage, receiveAuthTypedData, SignedQuoteSchema } from "@holdfast/quotes";
import { paidFetch } from "@holdfast/agent";
import { commitSha, loadEnvFile, logTx, ROOT, writeEvidence } from "./lib/env";
import { resolve } from "node:path";

loadEnvFile(resolve(ROOT, ".env"));
const arg = (k: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? (process.argv[i + 1]?.startsWith("--") ? "true" : (process.argv[i + 1] ?? "true")) : undefined;
};
const base = (arg("url") ?? process.env.HOLDFAST_URL ?? process.env.PUBLIC_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const product = arg("product") ?? "pulse";
const waitSettle = arg("wait-settle") !== undefined;
const steps: Array<{ name: string; ok: boolean; txHash?: string; detail?: string; at: string; ms?: number }> = [];
const t0 = Date.now();
const step = (name: string, ok: boolean, extra: { txHash?: string; detail?: string } = {}) => {
  steps.push({ name, ok, ...extra, at: new Date().toISOString(), ms: Date.now() - t0 });
  console.log(`${ok ? "✓" : "✗"} ${name}${extra.txHash ? "  " + extra.txHash : ""}${extra.detail ? "  " + extra.detail : ""}`);
};
// Local E2E stacks only: the server trusts this header solely when it runs with E2E=1, so reruns get a fresh drip window.
const testIp: Record<string, string> = process.env.E2E_CLIENT_IP ? { "x-e2e-client-ip": process.env.E2E_CLIENT_IP } : {};
const j = async <T,>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> => {
  const r = await fetch(base + path, { ...init, headers: { "content-type": "application/json", ...testIp, ...(init?.headers ?? {}) } });
  return { status: r.status, body: (await r.json().catch(() => null)) as T };
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failed = false;
let real = false; // only Aevum testnet runs are evidence; local runs are labelled as such
const tx = (kind: string, hash: string, note = "") => real && logTx(kind, hash, note);
const finish = (extra: Record<string, unknown> = {}) => {
  const out = { base, product, commit: commitSha(), at: new Date(t0).toISOString(), ok: !failed, durationSec: Math.round((Date.now() - t0) / 1000), steps, ...extra };
  const f = writeEvidence(`${real ? "smoke" : "local-smoke"}-${new Date(t0).toISOString().replace(/[:.]/g, "-")}.json`, out);
  console.log(`\n${failed ? "FAILED" : "OK"} — evidence ${f}`);
  process.exit(failed ? 1 : 0);
};

try {
  const h = await j<{ ok: boolean; chainId: number; escrow: Hex; rpc: { ok: boolean } }>("/api/health");
  step("health", h.status === 200 && h.body.rpc.ok, { detail: `chain ${h.body.chainId}, escrow ${h.body.escrow}, all-ok ${h.body.ok}` });
  const cfgChain = h.body.chainId;
  real = cfgChain === 44005;
  const rpcUrl = process.env.AEVUM_RPC_URL ?? "https://rpc-test.qday.info";
  const pub = createPublicClient({ transport: http(rpcUrl) });
  const rpcChain = await pub.getChainId();
  if (rpcChain !== cfgChain) throw new Error(`AEVUM_RPC_URL ${rpcUrl} is chain ${rpcChain} but the server runs on chain ${cfgChain}; set AEVUM_RPC_URL to the server's RPC.`);
  // The token is whatever the escrow settles in (tUSD8 on Aevum, a mock locally): read it from the chain.
  const token = (await pub.readContract({ address: h.body.escrow, abi: [{ type: "function", name: "token", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] }] as const, functionName: "token" })) as Hex;

  const burner = privateKeyToAccount(generatePrivateKey());
  const drip = await j<{ txHash: Hex; error?: string; message?: string }>("/api/demo/drip", { method: "POST", body: JSON.stringify({ address: burner.address, product }) });
  step("drip tUSD8 to a fresh burner", drip.status === 202, { txHash: drip.body.txHash, detail: drip.body.message });
  if (drip.status !== 202) throw new Error("drip failed");
  tx("smoke drip", drip.body.txHash, `to burner ${burner.address}`);
  await pub.waitForTransactionReceipt({ hash: drip.body.txHash });

  const q = await j<{ signedQuote: unknown; authWindow: { recommendedSeconds: number } }>("/api/demo/quote", { method: "POST", body: JSON.stringify({ product, payer: burner.address }) });
  const sq = SignedQuoteSchema.parse(q.body.signedQuote);
  step("merchant-signed quote", q.status === 200, { detail: `${sq.quote.amount} µtUSD8, order ${sq.quote.orderId.slice(0, 10)}…` });
  const validBefore = BigInt(Math.floor(Date.now() / 1000) + q.body.authWindow.recommendedSeconds);
  const auth = authorizationFor(sq.escrow, sq.quote, burner.address, validBefore);
  const signature = await burner.signTypedData(receiveAuthTypedData(cfgChain, token, auth));
  const pay = await j<{ txHash: Hex; merchant: Hex; orderId: Hex; message?: string }>("/api/relay/pay", {
    method: "POST",
    body: JSON.stringify({ signedQuote: q.body.signedQuote, authorization: { from: burner.address, validAfter: "0", validBefore: validBefore.toString(), signature } }),
  });
  step("gasless payWithAuthorization relayed", pay.status === 202, { txHash: pay.body.txHash, detail: pay.body.message });
  if (pay.status !== 202) throw new Error("relay failed");
  tx("smoke payWithAuthorization", pay.body.txHash, `order ${pay.body.orderId.slice(0, 10)}…`);
  const rcpt = await pub.waitForTransactionReceipt({ hash: pay.body.txHash });
  step("payment mined (Paid, in escrow)", rcpt.status === "success", { detail: `block ${rcpt.blockNumber}` });
  const bal = await pub.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [burner.address] });
  step("burner paid exactly the amount", bal === 0n, { detail: `remaining ${bal}` });

  const order = () => j<{ stage: string; state: string; txs: { settle: string | null }; stageTimes: Record<string, number>; finality: unknown }>(`/api/orders/${pay.body.merchant}/${pay.body.orderId}`);
  let o = await order();
  for (let i = 0; i < 30 && !["PAID", "BATCHED", "VIRTUALIZED", "VERIFIED", "SETTLED"].includes(o.body.stage); i++) (await sleep(2000), (o = await order()));
  step("receipt shows the payment", o.status === 200 && o.body.state === "Paid", { detail: `stage ${o.body.stage}` });
  step("not Settled before Verified", o.body.stage !== "SETTLED" || o.body.state === "Settled", { detail: o.body.stage });

  const dsig = await burner.signMessage({ message: deliverMessage(pay.body.merchant, pay.body.orderId) });
  const dv = await fetch(`${base}/api/deliver/${pay.body.merchant}/${pay.body.orderId}`, { headers: { "x-holdfast-payer": burner.address, "x-holdfast-signature": dsig } });
  const dvb = (await dv.json()) as { deliver: boolean; tier?: string; stage: string };
  step(`delivery follows policy (${product})`, product === "dataset" ? dv.status === 202 && !dvb.deliver : dv.status === 200 && dvb.tier === "instant", { detail: `${dv.status} ${dvb.tier ?? "held"} at ${dvb.stage}` });

  if (arg("agent") !== undefined && process.env.AGENT_PRIVATE_KEY) {
    const account = privateKeyToAccount(process.env.AGENT_PRIVATE_KEY as Hex);
    const budget = { total: 20_000n, spent: 0n };
    const r = await paidFetch(`${base}/api/agent/data/pulse`, { account, pinned: { chainId: cfgChain, token, escrow: sq.escrow }, budget, maxPerCall: 10_000n });
    step("agent 402 → X-PAYMENT → 200", r.ok, { txHash: r.ok ? (r.payment?.txHash ?? undefined) : undefined, detail: r.ok ? `${r.payment?.tier} at ${r.payment?.stage}` : r.detail });
    if (r.ok && r.payment?.txHash) tx("smoke agent 402 payment", r.payment.txHash);
  }

  if (waitSettle) {
    const deadline = Date.now() + 4 * 3600_000;
    let last = "";
    while (Date.now() < deadline) {
      o = await order();
      if (o.body.stage !== last) console.log(`  … ${o.body.stage} at +${Math.round((Date.now() - t0) / 1000)}s`), (last = o.body.stage);
      if (o.body.stage === "SETTLED" && o.body.txs.settle) break;
      await sleep(30_000);
    }
    step("Settled after Verified, by the keeper", o.body.stage === "SETTLED" && Boolean(o.body.txs.settle), { txHash: o.body.txs.settle ?? undefined, detail: JSON.stringify(o.body.stageTimes) });
    if (o.body.txs.settle) tx("smoke settle (keeper)", o.body.txs.settle, `order ${pay.body.orderId.slice(0, 10)}…`);
  }
  failed = steps.some((s) => !s.ok);
  finish({ order: { merchant: pay.body.merchant, orderId: pay.body.orderId, receipt: `${base}/receipt/${pay.body.merchant}/${pay.body.orderId}` }, finality: o.body.finality });
} catch (e) {
  failed = true;
  step("error", false, { detail: (e as Error).message });
  finish();
}
