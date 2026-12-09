/**
 * pnpm local — the whole of Holdfast on this machine, no network: anvil (Shanghai, 1 s blocks) with MockUSD8 +
 * HoldfastEscrow, AevumSim in front of it (zkevm_* finality with short, adjustable delays), the keeper loop,
 * and the web app. anvil's public keys are fine here (chain 31337) and refused on 44005 by config.
 *
 *   pnpm local                 # dev server on :3000
 *   pnpm local --prod          # next start (after next build), used by Playwright
 *   LOCAL_PORT=3100 pnpm local
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import { holdfastEscrowAbi } from "@aevum-kit/aevum";
import { ANVIL_KEYS, ROOT, deployLocal, startAnvil } from "@aevum-kit/aevum/testing";
import { AevumSim } from "sim";

const prod = process.argv.includes("--prod");
const port = Number(process.env.LOCAL_PORT ?? 3000);
const verifyMs = Number(process.env.SIM_VERIFY_MS ?? 25_000);

const anvil = await startAnvil({ blockTime: 1 });
const d = await deployLocal({ anvil });
const sim = await new AevumSim({ upstream: anvil.url, port: Number(process.env.SIM_PORT ?? 0), virtualizeDelayMs: 6_000, verifyDelayMs: verifyMs, blocksPerBatch: 4 }).start();

const merchantKey = ANVIL_KEYS[1];
const relayerKey = ANVIL_KEYS[2];
const keeperKey = ANVIL_KEYS[3];
const agentKey = ANVIL_KEYS[4];
const merchant = privateKeyToAccount(merchantKey);
await d.mint(merchant.address, 1_000_000_000n); // drip source for demo burners
await d.mint(privateKeyToAccount(agentKey).address, 100_000_000n);
const h = await d.wallet(merchant).writeContract({
  address: d.escrow,
  abi: holdfastEscrowAbi,
  functionName: "setPolicy",
  args: [{ keeper: privateKeyToAccount(keeperKey).address, minHoldSeconds: 10, settleStage: 3, instantDeliveryMax: 50_000n, maxUnsettledPerPayer: 200_000n }],
  type: "legacy",
});
await d.pub.waitForTransactionReceipt({ hash: h });

const dataDir = mkdtempSync(join(tmpdir(), "holdfast-local-"));
const env: Record<string, string> = {
  AEVUM_RPC_URL: sim.url,
  NEXT_PUBLIC_AEVUM_RPC_URL: sim.url,
  CHAIN_ID: String(anvil.chainId),
  TUSD8_ADDRESS: d.token,
  ESCROW_ADDRESS: d.escrow,
  ESCROW_DEPLOY_BLOCK: "0",
  RELAYER_PRIVATE_KEY: relayerKey,
  KEEPER_PRIVATE_KEY: keeperKey,
  DEMO_MERCHANT_PRIVATE_KEY: merchantKey,
  AGENT_PRIVATE_KEY: agentKey,
  DATA_DIR: dataDir,
  FINALITY_SOURCE: "sim",
  WEBHOOK_SIGNING_SALT: "local-only-salt-0123456789",
  PUBLIC_BASE_URL: `http://localhost:${port}`,
  EXPLORER_URL: "http://localhost/explorer",
  KEEPER_POLL_MS: "2000",
  MAX_AUTH_WINDOW_SEC: "86400",
  AUTH_WINDOW_MARGIN_SEC: "300",
  EVIDENCE_DIR: resolve(ROOT, "evidence"),
  // E2E only: each Playwright test presents its own client IP, so per-IP limits are tested, not shared.
  ...(process.env.E2E === "1" ? { TRUSTED_IP_HEADER: "x-e2e-client-ip" } : {}),
};
writeFileSync(join(dataDir, "local.env"), Object.entries(env).map(([k, v]) => `${k}=${v}`).join("\n"));
const childEnv = { ...process.env, ...env, NODE_ENV: prod ? "production" : "development", NEXT_TELEMETRY_DISABLED: "1" };

const kids: ChildProcess[] = [];
const run = (cmd: string, args: string[], cwd: string, name: string) => {
  const p = spawn(cmd, args, { cwd, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
  const tag = (b: Buffer) => b.toString().split("\n").filter(Boolean).forEach((l) => console.log(`[${name}] ${l}`));
  p.stdout.on("data", tag);
  p.stderr.on("data", tag);
  kids.push(p);
  return p;
};
// Real binaries, not npx wrappers: signals must reach the processes that hold ports.
run(resolve(ROOT, "node_modules/.bin/tsx"), ["src/main.ts"], resolve(ROOT, "keeper"), "keeper");
run(resolve(ROOT, "web/node_modules/.bin/next"), [prod ? "start" : "dev", "-p", String(port)], resolve(ROOT, "web"), "web");

console.log(`\nHoldfast local stack
  web        http://localhost:${port}
  rpc (sim)  ${sim.url}   (anvil ${anvil.url})
  escrow     ${d.escrow}
  tUSD8      ${d.token}  (MockUSD8)
  data       ${dataDir}
  verify     batches verify ~${verifyMs / 1000}s after virtualizing (SIM_VERIFY_MS)\n`);

// Children must never outlive the stack (a stale web server on the port would talk to a dead chain).
const killKids = () => {
  for (const k of kids) if (k.exitCode === null) k.kill("SIGTERM");
};
const stop = async () => {
  killKids();
  await sim.stop();
  await anvil.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
process.on("SIGHUP", stop);
process.on("exit", killKids);
for (const k of kids) k.on("exit", (code) => code && code !== 0 && !k.killed && (console.error(`child exited with ${code}; stopping`), stop()));
