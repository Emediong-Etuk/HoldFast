import "server-only";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/** Committed evidence/*.json (copied into the image at /app/evidence). Resolved at runtime, not traced into the bundle. */
export function evidenceDir(): string | null {
  const candidates = [process.env.EVIDENCE_DIR, resolve(/*turbopackIgnore: true*/ process.cwd(), "evidence"), resolve(/*turbopackIgnore: true*/ process.cwd(), "../evidence")];
  for (const p of candidates) if (p && existsSync(/*turbopackIgnore: true*/ p)) return p;
  return null;
}

export function evidenceFiles(): string[] {
  const dir = evidenceDir();
  return dir ? readdirSync(/*turbopackIgnore: true*/ dir).filter((f) => f.endsWith(".json")).sort() : [];
}

export function readEvidence<T = unknown>(file: string): T | null {
  const dir = evidenceDir();
  if (!dir || file.includes("/") || file.includes("..")) return null;
  try {
    return JSON.parse(readFileSync(/*turbopackIgnore: true*/ resolve(dir, file), "utf8")) as T;
  } catch {
    return null;
  }
}

export interface LagSummary {
  file: string;
  samples: number;
  durationMin: number;
  lagBlocks: { p50: number; p95: number };
  lagSeconds: { p50: number; p95: number };
  timeToVerifiedSec?: { n: number; p50: number; p95: number };
}

/** The longest Phase 0 lag measurement (evidence/lag-*.json): the numbers behind the problem sentence. */
export function lagSummary(): LagSummary | null {
  let best: LagSummary | null = null;
  for (const f of evidenceFiles().filter((x) => x.startsWith("lag-"))) {
    const s = readEvidence<{ summary?: Omit<LagSummary, "file"> }>(f)?.summary;
    if (s && (!best || s.samples > best.samples)) best = { ...s, file: f };
  }
  return best;
}

export interface TestSummary {
  generatedAt: string;
  commit: string;
  totals: Record<string, { passed: number; failed: number; skipped: number }>;
  coverage?: Record<string, number>;
}
export const testSummary = () => readEvidence<TestSummary>("test-summary.json");
export const deployEvidence = () => readEvidence<{ escrow: string; txHash: string; block: number; commit: string }>("deploy.json");
