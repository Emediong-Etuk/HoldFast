/**
 * pnpm verify:bytecode — compare the deployed escrow's runtime code with a fresh `forge build`.
 *   ESCROW_ADDRESS=0x… pnpm verify:bytecode   (or reads evidence/deploy.json)
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPublicClient, http, type Address } from "viem";
import { aevumTestnet } from "@aevum-kit/aevum";
import { ROOT, RPC_URL } from "./lib/env";
import { compareRuntime } from "./lib/bytecode";

const deployFile = resolve(ROOT, "evidence/deploy.json");
const escrow = (process.env.ESCROW_ADDRESS ?? (existsSync(deployFile) ? JSON.parse(readFileSync(deployFile, "utf8")).escrow : undefined)) as Address | undefined;
if (!escrow) throw new Error("Set ESCROW_ADDRESS or run pnpm deploy:aevum first.");
if (!process.argv.includes("--no-build")) execFileSync("forge", ["build"], { cwd: resolve(ROOT, "contracts"), stdio: "inherit" });
const pub = createPublicClient({ chain: aevumTestnet, transport: http(RPC_URL) });
const code = await pub.getCode({ address: escrow });
if (!code || code === "0x") throw new Error(`No code at ${escrow} on ${RPC_URL}`);
const r = compareRuntime(code);
console.log(`${escrow} on chain ${await pub.getChainId()}: ${r.reason} (compiler ${r.compiler})`);
process.exit(r.matches ? 0 : 1);
