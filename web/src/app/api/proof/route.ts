import { listPayments, paymentCounts } from "@holdfast/server";
import { ctx, handle, json } from "@/lib/api";
import { evidenceFiles, readEvidence } from "@/lib/evidence";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Everything a judge needs: deploy evidence, real transactions by type, keeper actions, test summary. */
export const GET = handle(async (req) => {
  const x = await ctx(req);
  const read = (f: string) => readEvidence(f);
  const files = evidenceFiles();
  const smokes = files.filter((f) => f.startsWith("smoke-"));
  const keeperLog = x.db.$client.prepare("SELECT t, action, data FROM keeper_log ORDER BY id DESC LIMIT 50").all() as Array<{ t: number; action: string; data: string }>;
  return json({
    escrow: x.c.ESCROW_ADDRESS,
    token: x.c.TUSD8_ADDRESS,
    chainId: x.c.CHAIN_ID,
    explorer: x.c.EXPLORER_URL,
    deploy: read("deploy.json"),
    phase0: read("phase0.json"),
    verify: read("verify.json"),
    tests: read("test-summary.json"),
    latestSmoke: smokes.length ? read(smokes[smokes.length - 1]) : null,
    evidenceFiles: files,
    paymentCounts: paymentCounts(x.db),
    payments: listPayments(x.db, { limit: 50 }),
    keeperLog: keeperLog.map((k) => ({ ...k, data: JSON.parse(k.data) })),
  });
});
