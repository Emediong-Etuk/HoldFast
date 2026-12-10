/** Keeper entrypoint. `--once` runs a single pass (GitHub Actions cron fallback) and exits non-zero on errors. */
import { clients, config, log, openDb } from "@holdfast/server";
import { runPass } from "./pass";

const once = process.argv.includes("--once");
const c = config();
const db = openDb(c.DATA_DIR);
const cl = await clients();
log.info({ escrow: c.ESCROW_ADDRESS, chainId: c.CHAIN_ID, source: cl.source.name, keeper: cl.keeper?.account.address, once }, "keeper starting");

let stopping = false;
const stop = (sig: string) => {
  log.info({ sig }, "keeper stopping after this pass");
  stopping = true;
};
process.on("SIGTERM", () => stop("SIGTERM"));
process.on("SIGINT", () => stop("SIGINT"));
// Never die silently: log, then exit non-zero so the supervisor (start-prod.mjs) restarts the container.
for (const ev of ["uncaughtException", "unhandledRejection"] as const)
  process.on(ev, (e) => {
    log.fatal({ err: e instanceof Error ? e.message : String(e), ev }, "keeper crashed");
    process.exit(1);
  });
process.on("exit", (code) => log.info({ code }, "keeper exit"));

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
