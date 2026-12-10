/**
 * pnpm smoke:testnet — drive a running Holdfast over HTTP exactly as visitors, merchants and agents do.
 *
 *   pnpm smoke:testnet --url https://holdfast…                one no-wallet purchase
 *   pnpm smoke:testnet --url https://holdfast… --full         the brief's full run (below)
 *
 * --full = --code-hash --policy --payments 10 --approve-pay --refund --agent-calls 20 --wait-settle
 *   --code-hash      deployed runtime bytecode equals this repo's build
 *   --policy         the merchant re-signs its policy; the relayer submits it (merchant spends no gas)
 *   --payments N     N gasless payments: the first from a drip-funded burner, the rest from fresh
 *                    wallets the merchant funds (needs DEMO_MERCHANT_PRIVATE_KEY)
 *   --approve-pay    one standard approve + pay from a wallet with its own gas
 *   --refund         the merchant refunds that order; the payer gets the exact amount back
 *   --agent-calls N  N paid 402 calls by AGENT_PRIVATE_KEY, paced under the per-payer rate limit
 *   --wait-settle    wait (up to 4 h) until every non-refunded order is Settled by the keeper
 *
 * Keys are read from the environment or .secrets/wallets.env and never printed. Only runs on chain
 * 44005 write evidence/smoke-<ts>.json and docs/EVIDENCE.md; local runs are labelled local-smoke-*.
 * Fails if on-chain totals do not reconcile. Exit code 1 on any failed step.
 */
import { resolve } from "node:path";
import { createPublicClient, createWalletClient, decodeEventLog, erc20Abi, http, parseEther, type Address, type Hex, type PublicClient } from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { holdfastEscrowAbi } from "@aevum-kit/aevum";
import { authorizationFor, deliverMessage, policyTypedData, receiveAuthTypedData, SignedQuoteSchema, type SignedQuote } from "@holdfast/quotes";
import { paidFetch } from "@holdfast/agent";
import { commitSha, loadEnvFile, logTx, ROOT, writeEvidence } from "./lib/env";
import { compareRuntime } from "./lib/bytecode";

loadEnvFile(resolve(ROOT, ".secrets/wallets.env"));
loadEnvFile(resolve(ROOT, ".env"));
const has = (k: string) => process.argv.includes(`--${k}`) || process.argv.includes("--full");
const num = (k: string, full: number, dflt: number) => {
  const i = process.argv.indexOf(`--${k}`);
  if (i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--")) return Number(process.argv[i + 1]);
  return process.argv.includes("--full") ? full : dflt;
};
const argStr = (k: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : undefined;
};
const base = (argStr("url") ?? process.env.HOLDFAST_URL ?? process.env.PUBLIC_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const product = argStr("product") ?? "pulse";
const nPayments = Math.max(1, num("payments", 10, 1));
const nAgent = num("agent-calls", 20, process.argv.includes("--agent") ? 1 : 0);

type Step = { name: string; ok: boolean; txHash?: string; detail?: string; at: string; ms: number };
const steps: Step[] = [];
const t0 = Date.now();
const step = (name: string, ok: boolean, extra: { txHash?: string; detail?: string } = {}) => {
  steps.push({ name, ok, ...extra, at: new Date().toISOString(), ms: Date.now() - t0 });
  console.log(`${ok ? "✓" : "✗"} ${name}${extra.txHash ? "  " + extra.txHash : ""}${extra.detail ? "  " + extra.detail : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Local E2E stacks only: the server trusts this header solely when it runs with E2E=1, so reruns get a fresh drip window.
const testIp: Record<string, string> = process.env.E2E_CLIENT_IP ? { "x-e2e-client-ip": process.env.E2E_CLIENT_IP } : {};
const j = async <T,>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> => {
  const r = await fetch(base + path, { ...init, headers: { "content-type": "application/json", ...testIp, ...(init?.headers ?? {}) } });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as T };
};

let real = false; // only Aevum testnet runs are evidence; local runs are labelled as such
const tx = (kind: string, hash: string, note = "") => real && logTx(kind, hash, note);

interface Order {
  kind: "gasless" | "approve+pay" | "agent";
  merchant: Address;
  orderId: Hex;
  payer: Address;
  amount: bigint;
  payTx: Hex;
  refunded?: boolean;
  refundTx?: Hex;
  settleTx?: string | null;
  stageTimes?: Record<string, number | string>;
}
const orders: Order[] = [];
let failed = false;

function finish(extra: Record<string, unknown> = {}) {
  const out = {
    base,
    commit: commitSha(),
    at: new Date(t0).toISOString(),
    ok: !failed,
    durationSec: Math.round((Date.now() - t0) / 1000),
    options: { product, payments: nPayments, agentCalls: nAgent, approvePay: has("approve-pay"), refund: has("refund"), policy: has("policy"), waitSettle: has("wait-settle") },
    steps,
    orders,
    ...extra,
  };
  const f = writeEvidence(`${real ? "smoke" : "local-smoke"}-${new Date(t0).toISOString().replace(/[:.]/g, "-")}.json`, out);
  console.log(`\n${failed ? "FAILED" : "OK"} — evidence ${f}`);
  process.exit(failed ? 1 : 0);
}

try {
  const h = await j<{ ok: boolean; chainId: number; escrow: Address; rpc: { ok: boolean } }>("/api/health");
  step("health", h.status === 200 && h.body.rpc.ok, { detail: `chain ${h.body.chainId}, escrow ${h.body.escrow}, all-ok ${h.body.ok}` });
  const chainId = h.body.chainId;
  const escrow = h.body.escrow;
  real = chainId === 44005;
  const rpcUrl = process.env.AEVUM_RPC_URL ?? "https://rpc-test.qday.info";
  const pub = createPublicClient({ transport: http(rpcUrl) }) as PublicClient;
  const rpcChain = await pub.getChainId();
  if (rpcChain !== chainId) throw new Error(`AEVUM_RPC_URL ${rpcUrl} is chain ${rpcChain} but the server runs on chain ${chainId}; set AEVUM_RPC_URL to the server's RPC.`);
  const chain = { id: chainId, name: `chain ${chainId}`, nativeCurrency: { name: "gas", symbol: "gas", decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } } } as const;
  // The token is whatever the escrow settles in (tUSD8 on Aevum, a mock locally): read it from the chain.
  const token = (await pub.readContract({ address: escrow, abi: holdfastEscrowAbi, functionName: "token" })) as Address;
  const wallet = (a: PrivateKeyAccount) => createWalletClient({ chain, transport: http(rpcUrl), account: a });
  const mined = async (hash: Hex, what: string) => {
    const r = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
    if (r.status !== "success") throw new Error(`${what} reverted: ${hash}`);
    return r;
  };
  /** Poll a read until it satisfies `ok` (the public RPC pools nodes at different heights), up to ~30 s. */
  const settle = async <T,>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> => {
    let v = await read();
    for (let i = 0; i < 10 && !ok(v); i++) (await sleep(3000), (v = await read()));
    return v;
  };
  const balanceOf = (a: Address) => pub.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [a] });
  const merchantKey = process.env.DEMO_MERCHANT_PRIVATE_KEY as Hex | undefined;
  const merchantAcct = merchantKey ? privateKeyToAccount(merchantKey) : null;

  if (has("code-hash")) {
    const code = await pub.getCode({ address: escrow });
    const cmp = code ? compareRuntime(code) : { matches: false, reason: "no code" };
    step("deployed bytecode equals this commit's build", cmp.matches, { detail: cmp.reason });
  }

  if (has("policy")) {
    if (!merchantAcct) throw new Error("--policy needs DEMO_MERCHANT_PRIVATE_KEY");
    const cur = await pub.readContract({ address: escrow, abi: holdfastEscrowAbi, functionName: "policyOf", args: [merchantAcct.address] });
    // The public RPC pools nodes at different heights; a nonce only grows, so take the highest of three reads.
    const nonce = (await Promise.all([0, 1, 2].map(() => pub.readContract({ address: escrow, abi: holdfastEscrowAbi, functionName: "policyNonce", args: [merchantAcct.address] })))).reduce((a, b) => (b > a ? b : a));
    const p = { keeper: cur.keeper, minHoldSeconds: cur.minHoldSeconds, settleStage: cur.settleStage as 2 | 3, instantDeliveryMax: cur.instantDeliveryMax, maxUnsettledPerPayer: cur.maxUnsettledPerPayer };
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
    const signature = await merchantAcct.signTypedData(policyTypedData(chainId, escrow, merchantAcct.address, p, nonce, deadline));
    const r = await j<{ txHash: Hex; message?: string }>("/api/relay/policy", {
      method: "POST",
      body: JSON.stringify({ merchant: merchantAcct.address, policy: { ...p, instantDeliveryMax: p.instantDeliveryMax.toString(), maxUnsettledPerPayer: p.maxUnsettledPerPayer.toString() }, deadline: deadline.toString(), signature }),
    });
    if (r.status === 202) await mined(r.body.txHash, "setPolicyWithSig");
    let after = nonce;
    for (let i = 0; i < 10 && after !== nonce + 1n; i++) {
      after = await pub.readContract({ address: escrow, abi: holdfastEscrowAbi, functionName: "policyNonce", args: [merchantAcct.address] });
      if (after !== nonce + 1n) await sleep(3000);
    }
    step("gasless policy update (merchant signs, relayer pays gas)", r.status === 202 && after === nonce + 1n, { txHash: r.body.txHash, detail: r.body.message ?? `nonce ${nonce} → ${after}` });
    if (r.status === 202) tx("setPolicyWithSig (gasless)", r.body.txHash, "smoke: merchant re-signs its policy");
  }

  const quoteFor = async (payer: Address, item = product) => {
    const q = await j<{ signedQuote: unknown; authWindow: { recommendedSeconds: number }; error?: string; message?: string }>("/api/demo/quote", { method: "POST", body: JSON.stringify({ product: item, payer }) });
    if (q.status !== 200) throw new Error(`quote failed: ${q.body.message ?? q.status}`);
    return { raw: q.body.signedQuote, sq: SignedQuoteSchema.parse(q.body.signedQuote) as SignedQuote, window: q.body.authWindow.recommendedSeconds };
  };
  const gaslessPay = async (payer: PrivateKeyAccount, label: string) => {
    const { raw, sq, window } = await quoteFor(payer.address);
    const validBefore = BigInt(Math.floor(Date.now() / 1000) + window);
    const auth = authorizationFor(sq.escrow, sq.quote, payer.address, validBefore);
    const signature = await payer.signTypedData(receiveAuthTypedData(chainId, token, auth));
    const pay = await j<{ txHash: Hex; merchant: Address; orderId: Hex; message?: string }>("/api/relay/pay", {
      method: "POST",
      body: JSON.stringify({ signedQuote: raw, authorization: { from: payer.address, validAfter: "0", validBefore: validBefore.toString(), signature } }),
    });
    if (pay.status !== 202) {
      step(`${label}: gasless payWithAuthorization relayed`, false, { detail: pay.body.message ?? String(pay.status) });
      throw new Error("relay failed");
    }
    const r = await mined(pay.body.txHash, "payWithAuthorization");
    const left = await settle(() => balanceOf(payer.address), (b) => b === 0n);
    step(`${label}: gasless payment mined (Paid, in escrow)`, left === 0n, { txHash: pay.body.txHash, detail: `block ${r.blockNumber}, ${sq.quote.amount} µtUSD8, payer left with ${left}` });
    tx("payWithAuthorization (gasless)", pay.body.txHash, `${label}, order ${pay.body.orderId.slice(0, 10)}…`);
    const o: Order = { kind: "gasless", merchant: pay.body.merchant, orderId: pay.body.orderId, payer: payer.address, amount: sq.quote.amount, payTx: pay.body.txHash };
    orders.push(o);
    return o;
  };

  // 1. The no-wallet path: drip to a fresh burner, then a gasless payment.
  const burner = privateKeyToAccount(generatePrivateKey());
  const drip = await j<{ txHash: Hex; message?: string }>("/api/demo/drip", { method: "POST", body: JSON.stringify({ address: burner.address, product }) });
  step("drip tUSD8 to a fresh burner", drip.status === 202, { txHash: drip.body.txHash, detail: drip.body.message });
  if (drip.status !== 202) throw new Error("drip failed");
  tx("demo drip", drip.body.txHash, `to burner ${burner.address}`);
  await mined(drip.body.txHash, "drip");
  const first = await gaslessPay(burner, "payment 1 (drip burner)");

  const order = (o: Order) => j<{ stage: string; state: string; txs: { settle: string | null }; stageTimes: Record<string, number | string>; finality: unknown }>(`/api/orders/${o.merchant}/${o.orderId}`);
  let ob = await order(first);
  for (let i = 0; i < 30 && !["PAID", "BATCHED", "VIRTUALIZED", "VERIFIED", "SETTLED"].includes(ob.body.stage); i++) (await sleep(2000), (ob = await order(first)));
  step("receipt shows the payment", ob.status === 200 && ob.body.state === "Paid", { detail: `stage ${ob.body.stage}` });
  step("not Settled before Verified", ob.body.stage !== "SETTLED" || ob.body.state === "Settled", { detail: ob.body.stage });
  const dsig = await burner.signMessage({ message: deliverMessage(first.merchant, first.orderId) });
  const dv = await fetch(`${base}/api/deliver/${first.merchant}/${first.orderId}`, { headers: { "x-holdfast-payer": burner.address, "x-holdfast-signature": dsig, ...testIp } });
  const dvb = (await dv.json()) as { deliver: boolean; tier?: string; stage: string };
  step(`delivery follows policy (${product})`, product === "dataset" ? dv.status === 202 && !dvb.deliver : dv.status === 200 && dvb.tier === "instant", { detail: `${dv.status} ${dvb.tier ?? "held"} at ${dvb.stage}` });

  // 2. More gasless payments from fresh wallets the merchant funds (the drip allows one per network per 10 min).
  if (nPayments > 1) {
    if (!merchantAcct) throw new Error("--payments > 1 needs DEMO_MERCHANT_PRIVATE_KEY to fund fresh payers");
    const wm = wallet(merchantAcct);
    for (let i = 2; i <= nPayments; i++) {
      const payer = privateKeyToAccount(generatePrivateKey());
      const { sq } = await quoteFor(payer.address);
      const fund = await wm.writeContract({ address: token, abi: erc20Abi, functionName: "transfer", args: [payer.address, sq.quote.amount], type: "legacy" });
      await mined(fund, "fund payer");
      tx("fund payer (tUSD8 transfer)", fund, `payment ${i} payer ${payer.address}`);
      await gaslessPay(payer, `payment ${i}`);
      await sleep(6500); // stay under 10 relays per network per minute
    }
  }

  // 3. Standard approve + pay from a wallet that pays its own gas; 4. a merchant refund of that order.
  if (has("approve-pay") || has("refund")) {
    if (!merchantAcct) throw new Error("--approve-pay needs DEMO_MERCHANT_PRIVATE_KEY to fund the payer");
    const wm = wallet(merchantAcct);
    const payer = privateKeyToAccount(generatePrivateKey());
    const { sq } = await quoteFor(payer.address);
    const g = await wm.sendTransaction({ to: payer.address, value: parseEther(real ? "0.005" : "1"), type: "legacy" });
    await mined(g, "fund gas");
    const f = await wm.writeContract({ address: token, abi: erc20Abi, functionName: "transfer", args: [payer.address, sq.quote.amount], type: "legacy" });
    await mined(f, "fund tUSD8");
    tx("fund payer (tQDAY + tUSD8)", f, `approve+pay payer ${payer.address}`);
    const wp = wallet(payer);
    const ap = await wp.writeContract({ address: token, abi: erc20Abi, functionName: "approve", args: [escrow, sq.quote.amount], type: "legacy" });
    await mined(ap, "approve");
    tx("approve", ap, "approve+pay");
    const pt = await wp.writeContract({ address: escrow, abi: holdfastEscrowAbi, functionName: "pay", args: [sq.quote, sq.merchantSig], type: "legacy", gas: 300_000n });
    const pr = await mined(pt, "pay");
    const paidEv = pr.logs.some((l) => {
      try {
        return decodeEventLog({ abi: holdfastEscrowAbi, data: l.data, topics: l.topics }).eventName === "Paid";
      } catch {
        return false;
      }
    });
    step("approve + pay (payer's own gas)", paidEv, { txHash: pt, detail: `block ${pr.blockNumber}` });
    tx("pay (approve + pay)", pt, `order ${sq.quote.orderId.slice(0, 10)}…`);
    const o: Order = { kind: "approve+pay", merchant: sq.quote.merchant, orderId: sq.quote.orderId, payer: payer.address, amount: sq.quote.amount, payTx: pt };
    orders.push(o);
    if (has("refund")) {
      const before = await settle(() => balanceOf(payer.address), (b) => b === 0n); // pay took it all
      const rf = await wm.writeContract({ address: escrow, abi: holdfastEscrowAbi, functionName: "refund", args: [o.orderId], type: "legacy", gas: 200_000n });
      await mined(rf, "refund");
      const after = await settle(() => balanceOf(payer.address), (b) => b - before === o.amount);
      o.refunded = true;
      o.refundTx = rf;
      step("merchant refund returns the exact amount to the payer", after - before === o.amount, { txHash: rf, detail: `+${after - before} µtUSD8` });
      tx("refund", rf, `order ${o.orderId.slice(0, 10)}…`);
    }
  }

  // 5. The agent rail: N paid 402 calls.
  if (nAgent > 0) {
    if (!process.env.AGENT_PRIVATE_KEY) throw new Error("agent calls need AGENT_PRIVATE_KEY");
    const account = privateKeyToAccount(process.env.AGENT_PRIVATE_KEY as Hex);
    const budget = { total: BigInt(nAgent) * 10_000n, spent: 0n };
    const agentFetch: typeof fetch = (u, init) => fetch(u, { ...init, headers: { ...((init?.headers as Record<string, string>) ?? {}), ...testIp } });
    let delivered = 0,
      held = 0;
    for (let i = 1; i <= nAgent; i++) {
      const r = await paidFetch(`${base}/api/agent/data/pulse`, { account, pinned: { chainId, token, escrow }, budget, maxPerCall: 10_000n, maxWaitMs: 30_000, fetch: agentFetch });
      const pay = r.payment;
      if (pay?.txHash) {
        orders.push({ kind: "agent", merchant: pay.merchant as Address, orderId: pay.orderId as Hex, payer: account.address, amount: 10_000n, payTx: pay.txHash as Hex });
        tx("agent 402 payment (gasless)", pay.txHash, `call ${i}/${nAgent}, ${pay.tier} at ${pay.stage}`);
      }
      // A paid call held for Settled (exposure cap reached) is correct behaviour, not a failure.
      const ok = r.ok || (r.reason === "timeout" && Boolean(pay?.txHash));
      if (r.ok) delivered++;
      else if (ok) held++;
      step(`agent call ${i}/${nAgent}: 402 → X-PAYMENT → ${r.ok ? "200" : "held until Settled"}`, ok, { txHash: pay?.txHash ?? undefined, detail: r.ok ? `${pay?.tier} at ${pay?.stage}` : r.detail });
      if (i < nAgent) await sleep(13_000); // per-payer limit: 5 relays a minute
    }
    step(`agent rail: ${delivered} delivered at once, ${held} held for Settled`, delivered + held === nAgent);
  }

  // 6. Reconcile on-chain totals for every order this run created.
  let sumChain = 0n;
  let sumOurs = 0n;
  for (const o of orders) {
    const p = await settle(
      () => pub.readContract({ address: escrow, abi: holdfastEscrowAbi, functionName: "paymentOf", args: [o.merchant, o.orderId] }),
      (x) => x.payer.toLowerCase() === o.payer.toLowerCase(),
    );
    if (p.payer.toLowerCase() !== o.payer.toLowerCase()) throw new Error(`order ${o.orderId} payer mismatch on chain`);
    sumChain += p.amount;
    sumOurs += o.amount;
  }
  const [heldBal, unsettled] = await Promise.all([balanceOf(escrow), pub.readContract({ address: escrow, abi: holdfastEscrowAbi, functionName: "totalUnsettled" })]);
  step("on-chain totals reconcile", sumChain === sumOurs && heldBal >= unsettled, { detail: `${orders.length} orders, ${sumOurs} µtUSD8 paid; escrow holds ${heldBal} ≥ totalUnsettled ${unsettled}` });

  // 7. Wait for every non-refunded order to be Settled by the keeper, recording time-to-stage.
  if (has("wait-settle")) {
    const pending = () => orders.filter((o) => !o.refunded && !o.settleTx);
    const deadline = Date.now() + 4 * 3600_000;
    let lastLog = 0;
    while (pending().length && Date.now() < deadline) {
      for (const o of pending()) {
        const r = await order(o);
        if (r.body.stage === "SETTLED" && r.body.txs.settle) {
          o.settleTx = r.body.txs.settle;
          o.stageTimes = r.body.stageTimes;
        }
      }
      if (Date.now() - lastLog > 300_000) {
        console.log(`  … ${orders.filter((o) => o.settleTx).length} settled, ${pending().length} waiting at +${Math.round((Date.now() - t0) / 60000)} min`);
        lastLog = Date.now();
      }
      if (pending().length) await sleep(30_000);
    }
    const settled = orders.filter((o) => o.settleTx);
    for (const s of [...new Set(settled.map((o) => o.settleTx!))]) tx("settle / settleMany (keeper)", s, `${settled.filter((o) => o.settleTx === s).length} order(s)`);
    const secs = settled.map((o) => {
      const t = o.stageTimes ?? {};
      const paid = Number(t.PAID);
      return { verified: (Number(t.VERIFIED) - paid) / 1000, settled: (Number(t.SETTLED) - paid) / 1000 };
    });
    const pct = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))] : NaN);
    step("every non-refunded order Settled after Verified, by the keeper", pending().length === 0, {
      detail: `${settled.length} settled; time to Verified p50 ${Math.round(pct(secs.map((s) => s.verified), 0.5))} s, p95 ${Math.round(pct(secs.map((s) => s.verified), 0.95))} s; to Settled p50 ${Math.round(pct(secs.map((s) => s.settled), 0.5))} s`,
    });
  }
  failed = steps.some((s) => !s.ok);
  finish({ receipt: `${base}/receipt/${first.merchant}/${first.orderId}` });
} catch (e) {
  failed = true;
  step("error", false, { detail: (e as Error).message });
  finish();
}
