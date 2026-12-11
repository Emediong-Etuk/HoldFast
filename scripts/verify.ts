/**
 * pnpm verify — anyone can check Holdfast's claims against the chain, with no Holdfast server.
 *
 *   ESCROW_ADDRESS=0x… pnpm verify            (or reads evidence/deploy.json)
 *
 * Checks, each printed with the RPC data behind it:
 *   1. The escrow's runtime bytecode equals this repo's build (immutables and metadata masked).
 *   2. The ABI has no owner, admin, pause, upgrade, sweep, rescue or withdraw function, and the
 *      EIP-1967 proxy slots are empty: nobody can move escrowed funds except by pay/settle/refund.
 *   3. token() is tUSD8.
 *   4. Conservation: tUSD8 held ≥ totalUnsettled() = ΣPaid − ΣSettled − ΣRefunded (from events).
 *   5. Every Settled order has a matching Paid event with the same amount and payer, and was settled
 *      either (a) after its Paid block was verified (batch(paid block) ≤ the batch the settler
 *      claimed, and that batch is verified now) or (b) by the 24-hour permissionless rule.
 *   6. Every transaction in docs/EVIDENCE.md exists on chain 44005 with status 1.
 *
 * Limitation (stated, not hidden): the chain records the settler's claimed verified batch, not the
 * L1 time it became verified. Check 5 proves the claim was true (the batch is verified now and
 * covers the paid block); the keeper's own logs and /monitor show it was true at settle time.
 * Writes evidence/verify.json. Exit code 1 if any check fails.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPublicClient, decodeEventLog, http, type Address, type Hex } from "viem";
import { aevumTestnet, erc20Abi, getAllLogsChunked, holdfastEscrowAbi } from "@aevum-kit/aevum";
import { CdkRpcSource, RpcClient } from "@holdfast/finality";
import { ROOT, RPC_URL, writeEvidence } from "./lib/env";
import { compareRuntime, loadArtifact } from "./lib/bytecode";

const TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483";
const FORBIDDEN = /owner|admin|pause|upgrade|sweep|rescue|withdraw|emergency|setToken|kill|destroy|migrate|transferOwnership/i;
const EIP1967_IMPL = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const EIP1967_ADMIN = "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103";

interface Check {
  name: string;
  ok: boolean | null; // null = skipped
  detail: string;
}
const checks: Check[] = [];
const add = (name: string, ok: boolean | null, detail: string) => {
  checks.push({ name, ok, detail });
  console.log(`${ok === null ? "SKIP" : ok ? "PASS" : "FAIL"}  ${name}\n      ${detail}`);
};

const deployFile = resolve(ROOT, "evidence/deploy.json");
const deploy = existsSync(deployFile) ? (JSON.parse(readFileSync(deployFile, "utf8")) as { escrow: Address; block: number }) : null;
const escrow = (process.env.ESCROW_ADDRESS ?? deploy?.escrow) as Address | undefined;
if (!escrow) throw new Error("Set ESCROW_ADDRESS or run pnpm deploy:aevum first (evidence/deploy.json).");
const fromBlock = BigInt(process.env.ESCROW_DEPLOY_BLOCK ?? deploy?.block ?? 0);

const pub = createPublicClient({ chain: aevumTestnet, transport: http(RPC_URL) });
const chainId = await pub.getChainId();
const real = chainId === 44005;
console.log(`Holdfast verifier · RPC ${RPC_URL} · chain ${chainId} · escrow ${escrow}\n`);

// The compiled contract is needed only to compare bytecode. contracts/out is not committed, so on a fresh clone
// build it once with Foundry; without Foundry that one check is skipped and every other check still runs.
const artifactPath = resolve(ROOT, "contracts/out/HoldfastEscrow.sol/HoldfastEscrow.json");
let artifactNote = "";
if (!existsSync(artifactPath)) {
  console.log("contracts/out is missing (it is not committed): running forge build once…");
  const b = spawnSync("forge", ["build"], { cwd: resolve(ROOT, "contracts"), encoding: "utf8" });
  if (b.error || b.status !== 0) artifactNote = b.error ? "Foundry is not installed (https://getfoundry.sh)" : `forge build failed: ${(b.stderr || b.stdout).trim().split("\n").pop()}`;
}
const artifact = existsSync(artifactPath) ? loadArtifact() : null;

// 1. Bytecode
const code = await pub.getCode({ address: escrow });
if (!code || code === "0x") {
  add("bytecode", false, `no code at ${escrow}`);
} else if (!artifact) {
  add("bytecode", null, `skipped: ${artifactNote || "no compiled contract"}. Install Foundry to recompile and compare; the other checks do not need it`);
} else {
  const cmp = compareRuntime(code, artifact);
  add("bytecode", cmp.matches, `${cmp.reason}; compiler ${cmp.compiler ?? "?"}; ${code.length / 2 - 1} bytes`);
}

// 2. No admin surface (the compiled ABI, or the ABI committed in packages/aevum when Foundry is missing)
const abi = (artifact?.abi ?? (holdfastEscrowAbi as unknown as Array<{ type: string; name?: string }>)) ?? [];
const fns = abi.filter((x) => x.type === "function").map((x) => x.name ?? "");
const bad = fns.filter((n) => FORBIDDEN.test(n));
const [impl, admin] = await Promise.all([pub.getStorageAt({ address: escrow, slot: EIP1967_IMPL }), pub.getStorageAt({ address: escrow, slot: EIP1967_ADMIN })]);
const zero = (x: Hex | undefined) => !x || BigInt(x) === 0n;
add(
  "no admin, pause, upgrade or sweep",
  bad.length === 0 && zero(impl) && zero(admin),
  `${fns.length} functions: ${fns.join(", ")}${bad.length ? ` — forbidden: ${bad.join(", ")}` : ""}; EIP-1967 impl slot ${zero(impl) ? "empty" : impl}, admin slot ${zero(admin) ? "empty" : admin}`,
);

// 3. Token
const token = (await pub.readContract({ address: escrow, abi: holdfastEscrowAbi, functionName: "token" })) as Address;
add("token is tUSD8", real ? token.toLowerCase() === TUSD8.toLowerCase() : null, real ? `token() = ${token}` : `local chain: token() = ${token}`);

// 4/5. Events
const head = await pub.getBlockNumber();
const logs = await getAllLogsChunked(pub, { address: escrow, fromBlock, toBlock: head });
type Ev = { eventName: string; args: Record<string, unknown>; blockNumber: bigint; tx: Hex };
const events: Ev[] = [];
for (const l of logs) {
  try {
    const d = decodeEventLog({ abi: holdfastEscrowAbi, data: l.data, topics: l.topics });
    events.push({ eventName: d.eventName, args: d.args as unknown as Record<string, unknown>, blockNumber: l.blockNumber!, tx: l.transactionHash! });
  } catch {
    /* not ours */
  }
}
const key = (a: Record<string, unknown>) => `${String(a.merchant).toLowerCase()}:${String(a.orderId)}`;
const paid = new Map<string, Ev>();
let sumPaid = 0n,
  sumSettled = 0n,
  sumRefunded = 0n;
for (const e of events) {
  if (e.eventName === "Paid") {
    paid.set(key(e.args), e);
    sumPaid += e.args.amount as bigint;
  } else if (e.eventName === "Settled") sumSettled += e.args.amount as bigint;
  else if (e.eventName === "Refunded") sumRefunded += e.args.amount as bigint;
}
const [held, totalUnsettled] = await Promise.all([
  pub.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [escrow] }) as Promise<bigint>,
  pub.readContract({ address: escrow, abi: holdfastEscrowAbi, functionName: "totalUnsettled" }) as Promise<bigint>,
]);
const derived = sumPaid - sumSettled - sumRefunded;
add(
  "conservation",
  held >= totalUnsettled && totalUnsettled === derived,
  `blocks ${fromBlock}–${head}: ${events.length} events; ΣPaid ${sumPaid} − ΣSettled ${sumSettled} − ΣRefunded ${sumRefunded} = ${derived}; totalUnsettled() ${totalUnsettled}; tUSD8 held ${held} (base units, 6 decimals)`,
);

const settled = events.filter((e) => e.eventName === "Settled");
const settleRows: unknown[] = [];
let settleOk = true;
// Use zkevm_* finality wherever the RPC serves it (Aevum, or the AevumSim locally).
const rpc = new RpcClient({ url: RPC_URL });
const hasCdk = await rpc.batch([{ method: "zkevm_verifiedBatchNumber" }]).then((r) => r[0] != null, () => false);
const src = hasCdk ? new CdkRpcSource(rpc) : null;
const chain = src ? await src.chainStatus() : null;
const blockTs = new Map<bigint, bigint>();
const tsOf = async (b: bigint) => {
  if (!blockTs.has(b)) blockTs.set(b, (await pub.getBlock({ blockNumber: b })).timestamp);
  return blockTs.get(b)!;
};
for (const s of settled) {
  const p = paid.get(key(s.args));
  const row: Record<string, unknown> = { orderId: s.args.orderId, merchant: s.args.merchant, settleTx: s.tx, settleBlock: s.blockNumber, claimedBatch: s.args.verifiedBatch, by: s.args.by };
  if (!p || p.args.amount !== s.args.amount || String(p.args.payer).toLowerCase() !== String(s.args.payer).toLowerCase()) {
    settleOk = false;
    row.result = "no matching Paid event";
    settleRows.push(row);
    continue;
  }
  row.paidTx = p.tx;
  row.paidBlock = p.blockNumber;
  const publicRule = (await tsOf(s.blockNumber)) >= (await tsOf(p.blockNumber)) + 86_400n;
  if (src && chain) {
    const bs = await src.blockStatus(p.blockNumber, chain);
    const claimed = BigInt(s.args.verifiedBatch as bigint);
    const covered = bs.batch !== null && bs.batch <= claimed && chain.verifiedBatch !== null && claimed <= chain.verifiedBatch;
    row.paidBatch = bs.batch;
    row.paidBlockVerifiedNow = bs.verified;
    row.result = bs.verified && covered ? "verified before settle" : publicRule ? "24h permissionless settle" : "NOT VERIFIED";
    if (!(bs.verified && covered) && !publicRule) settleOk = false;
  } else {
    row.result = publicRule ? "24h permissionless settle" : "local chain: finality not checkable";
  }
  settleRows.push(row);
}
add(
  "settled only after verified",
  src ? settleOk : null,
  src
    ? `${settled.length} Settled events; ${settleRows.filter((r) => (r as { result: string }).result === "verified before settle").length} verified before settle, ${settleRows.filter((r) => (r as { result: string }).result === "24h permissionless settle").length} by the 24h rule; verified batch now ${chain?.verifiedBatch}, consolidated block ${chain?.consolidatedBlock}`
    : `local chain: ${settled.length} Settled events (zkevm_* finality only exists on Aevum)`,
);

// 6. Evidence log
const evPath = resolve(ROOT, "docs/EVIDENCE.md");
const hashes = existsSync(evPath) ? [...readFileSync(evPath, "utf8").matchAll(/\/tx\/(0x[0-9a-fA-F]{64})/g)].map((m) => m[1] as Hex) : [];
if (!real || hashes.length === 0) {
  add("evidence transactions", null, real ? "docs/EVIDENCE.md has no transactions yet" : "local chain: docs/EVIDENCE.md lists Aevum transactions");
} else {
  const missing: string[] = [];
  for (const h of [...new Set(hashes)]) {
    const r = await pub.getTransactionReceipt({ hash: h }).catch(() => null);
    if (!r || r.status !== "success") missing.push(`${h} (${r ? r.status : "not found"})`);
  }
  add("evidence transactions", missing.length === 0, `${new Set(hashes).size} transactions in docs/EVIDENCE.md; ${missing.length ? "failed: " + missing.join(", ") : "all mined with status 1"}`);
}

const failed = checks.filter((c) => c.ok === false);
const file = writeEvidence(real ? "verify.json" : "local-verify.json", {
  at: new Date().toISOString(),
  rpc: RPC_URL,
  chainId,
  escrow,
  head,
  finality: chain ? { verifiedBatch: chain.verifiedBatch, consolidatedBlock: chain.consolidatedBlock, evidence: chain.evidence } : null,
  checks,
  settled: settleRows,
  ok: failed.length === 0,
});
const skipped = checks.filter((c) => c.ok === null).length;
console.log(`\n${failed.length ? `FAILED ${failed.length} check(s)` : skipped ? `ALL CHECKS PASSED (${skipped} skipped, see above)` : "ALL CHECKS PASSED"} · ${file}`);
process.exit(failed.length ? 1 : 0);
