#!/usr/bin/env -S npx tsx
/**
 * holdfast-agent
 *   run    --budget 0.10 --max-per-call 0.02 --calls 3 [--topic pulse] [--url http://localhost:3000] [--max-wait 600]
 *   status <txHash> [--url …]
 *
 * Env: AGENT_PRIVATE_KEY (never printed), and the pins CHAIN_ID, TUSD8_ADDRESS, ESCROW_ADDRESS.
 * Pins are local config, never taken from the server: a 402 that disagrees with them is refused.
 */
import { privateKeyToAccount } from "viem/accounts";
import { getAddress, type Hex } from "viem";
import { isAnvilAccount, TUSD8_ADDRESS } from "@aevum-kit/aevum";
import { parseTusd8, formatTusd8 } from "@holdfast/quotes";
import { paidFetch, type AgentEvent } from "./client";

function args(argv: string[]) {
  const out: Record<string, string> = {};
  const pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) out[a.slice(2)] = argv[i + 1] && !argv[i + 1]!.startsWith("--") ? argv[++i]! : "true";
    else pos.push(a);
  }
  return { out, pos };
}

function fmt(e: AgentEvent): string {
  switch (e.type) {
    case "request": return `→ GET ${e.url}`;
    case "402": return `← 402  price ${e.amount} tUSD8  merchant ${e.merchant}  delivery ${e.delivery}  instant≤${formatTusd8(BigInt(String(e.policy.instantDeliveryMax)))}`;
    case "refused": return `✗ refused to pay:\n    - ${e.reasons.join("\n    - ")}`;
    case "signed": return `✎ signed EIP-3009 locally (valid until ${new Date(Number(e.validBefore) * 1000).toISOString()})`;
    case "paid": return `● paid  tx ${e.txHash ?? "(pending)"}  stage ${e.stage}`;
    case "waiting": return `… ${e.stage}: waiting for Settled (eta ${e.etaSec ?? "?"} s), retry in ${e.retryAfterSec} s${e.hold ? `\n    why: ${e.hold}` : ""}`;
    case "delivered": return `✓ delivered at ${e.stage} (${e.tier})  ${e.bytes} bytes`;
    case "rejected": return `✗ server rejected the payment: ${e.error}`;
    case "error": return `✗ ${e.message}`;
  }
}

async function main() {
  const { out, pos } = args(process.argv.slice(2));
  const cmd = pos[0];
  const base = (out.url ?? process.env.HOLDFAST_URL ?? "http://localhost:3000").replace(/\/$/, "");
  if (cmd === "status") {
    const tx = pos[1];
    if (!tx || !/^0x[0-9a-fA-F]{64}$/.test(tx)) throw new Error("usage: agent status <txHash>");
    const r = await fetch(`${base}/api/tx/${tx}/finality`);
    console.log(JSON.stringify(await r.json(), null, 2));
    return;
  }
  if (cmd !== "run") {
    console.log("usage:\n  agent run --budget 0.10 --max-per-call 0.02 --calls 3 [--topic pulse] [--url URL]\n  agent status <txHash>");
    process.exit(cmd ? 2 : 0);
  }
  const key = process.env.AGENT_PRIVATE_KEY as Hex | undefined;
  if (!key) throw new Error("AGENT_PRIVATE_KEY is not set");
  const account = privateKeyToAccount(key);
  const chainId = Number(process.env.CHAIN_ID ?? 44005);
  if (chainId === 44005 && isAnvilAccount(account.address)) throw new Error("AGENT_PRIVATE_KEY is an anvil public key; refusing on Aevum testnet.");
  const escrow = process.env.ESCROW_ADDRESS;
  if (!escrow) throw new Error("ESCROW_ADDRESS is not set (pin it locally; the agent never takes it from the server)");
  const pinned = { chainId, token: getAddress(process.env.TUSD8_ADDRESS ?? TUSD8_ADDRESS), escrow: getAddress(escrow) };
  const budget = { total: parseTusd8(out.budget ?? "0.10"), spent: 0n };
  const maxPerCall = parseTusd8(out["max-per-call"] ?? "0.02");
  const calls = Math.max(1, Math.min(50, Number(out.calls ?? 3)));
  const topic = out.topic ?? "pulse";
  const maxWaitMs = Number(out["max-wait"] ?? 600) * 1000;
  console.log(`agent ${account.address}  budget ${formatTusd8(budget.total)} tUSD8  max/call ${formatTusd8(maxPerCall)}  calls ${calls}  topic ${topic}`);
  let failures = 0;
  for (let i = 1; i <= calls; i++) {
    console.log(`\n[${i}/${calls}]`);
    const r = await paidFetch(`${base}/api/agent/data/${encodeURIComponent(topic)}`, { account, pinned, budget, maxPerCall, maxWaitMs, onEvent: (e) => console.log("  " + fmt(e)) });
    if (r.ok) console.log("  data:", JSON.stringify(r.data).slice(0, 300));
    else {
      failures++;
      console.log(`  stopped: ${r.reason}: ${r.detail}`);
      if (r.reason === "refused") break;
    }
  }
  console.log(`\nspent ${formatTusd8(budget.spent)} of ${formatTusd8(budget.total)} tUSD8`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error("agent:", (e as Error).message);
  process.exit(1);
});
