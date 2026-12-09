import { readFileSync, readdirSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { listPayments } from "@holdfast/server";
import { ctx, handle, json } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Committed evidence/*.json (copied into the image at /app/evidence). Resolved at runtime, not traced into the bundle. */
function evidenceDir() {
  const candidates = [process.env.EVIDENCE_DIR, resolve(/*turbopackIgnore: true*/ process.cwd(), "evidence"), resolve(/*turbopackIgnore: true*/ process.cwd(), "../evidence")];
  for (const p of candidates) if (p && existsSync(/*turbopackIgnore: true*/ p)) return p;
  return null;
}

/** Everything a judge needs: deploy evidence, real transactions by type, keeper actions, test summary. */
export const GET = handle(async (req) => {
  const x = await ctx(req);
  const dir = evidenceDir();
  const read = (f: string) => {
    try {
      return dir ? JSON.parse(readFileSync(/*turbopackIgnore: true*/ resolve(dir, f), "utf8")) : null;
    } catch {
      return null;
    }
  };
  const files = dir ? readdirSync(/*turbopackIgnore: true*/ dir).filter((f) => f.endsWith(".json")).sort() : [];
  const smokes = files.filter((f) => f.startsWith("smoke-"));
  const keeperLog = x.db.$client.prepare("SELECT t, action, data FROM keeper_log ORDER BY id DESC LIMIT 50").all() as Array<{ t: number; action: string; data: string }>;
  return json({
    escrow: x.c.ESCROW_ADDRESS,
    token: x.c.TUSD8_ADDRESS,
    chainId: x.c.CHAIN_ID,
    explorer: x.c.EXPLORER_URL,
    deploy: read("deploy.json"),
    phase0: read("phase0.json"),
    tests: read("test-summary.json"),
    latestSmoke: smokes.length ? read(smokes[smokes.length - 1]) : null,
    evidenceFiles: files,
    payments: listPayments(x.db, { limit: 50 }),
    keeperLog: keeperLog.map((k) => ({ ...k, data: JSON.parse(k.data) })),
  });
});
