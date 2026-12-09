/** Keeper entrypoint. `--once` runs a single pass (GitHub Actions cron fallback) and exits non-zero on errors. */
import { clients, config, log, openDb } from "@holdfast/server";
import { runPass } from "./pass";

const once = process.argv.includes("--once");
const c = config();
const db = openDb(c.DATA_DIR);
const cl = await clients();
log.info({ escrow: c.ESCROW_ADDRESS, chainId: c.CHAIN_ID, source: cl.source.name, keeper: cl.keeper?.account.address, once }, "keeper starting");

let stopping = false;
process.on("SIGTERM", () => (stopping = true));
process.on("SIGINT", () => (stopping = true));

do {
  const t0 = Date.now();
  try {
    const r = await runPass(c, cl, db);
    log.info({ ms: Date.now() - t0, head: r.head, verified: r.consolidated, indexed: r.indexed, stages: r.stageChanges, settled: r.settled.length, resubmitted: r.resubmitted.length, webhooks: r.webhooks, errors: r.errors }, "keeper pass");
    if (once) process.exit(r.errors.length ? 1 : 0);
  } catch (e) {
    log.error({ err: (e as Error).message }, "keeper pass failed");
    if (once) process.exit(1);
  }
  const wait = Math.max(500, c.KEEPER_POLL_MS - (Date.now() - t0));
  for (let waited = 0; waited < wait && !stopping; waited += 250) await new Promise((r) => setTimeout(r, 250));
} while (!stopping);
log.info("keeper stopped");
