/** Shared helpers for scripts: env loading, proxy-aware fetch, evidence writing. */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { execSync } from "node:child_process";

export const ROOT = resolve(import.meta.dirname, "../..");
export const RPC_URL = process.env.AEVUM_RPC_URL ?? "https://rpc-test.qday.info";
export const EXPLORER = "https://explorer-test.qday.info";

/** Load KEY=VALUE files (without overriding real env). */
export function loadEnvFile(path: string) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

export function commitSha(): string {
  try {
    return execSync("git rev-parse HEAD", { cwd: ROOT }).toString().trim();
  } catch {
    return "unknown";
  }
}

export function writeEvidence(name: string, data: unknown) {
  mkdirSync(resolve(ROOT, "evidence"), { recursive: true });
  const p = resolve(ROOT, "evidence", name);
  writeFileSync(p, JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
  return p;
}

/** Append a line to docs/EVIDENCE.md's transaction log. */
export function logTx(kind: string, hash: string, note = "", finality?: unknown) {
  const p = resolve(ROOT, "docs/EVIDENCE.md");
  mkdirSync(resolve(ROOT, "docs"), { recursive: true });
  if (!existsSync(p)) {
    writeFileSync(
      p,
      "# Evidence log\n\nEvery transaction a Holdfast script sends on Aevum testnet (chain 44005) is appended here with its explorer link.\nFinality evidence (the exact RPC calls and results) lives in `evidence/*.json`.\n\n| Time (UTC) | Type | Transaction | Note |\n| --- | --- | --- | --- |\n",
    );
  }
  const f = finality ? ` ${JSON.stringify(finality, (_k, v) => (typeof v === "bigint" ? v.toString() : v)).slice(0, 0)}` : "";
  appendFileSync(p, `| ${new Date().toISOString()} | ${kind} | [${hash.slice(0, 10)}…](${EXPLORER}/tx/${hash}) | ${note}${f} |\n`);
}
