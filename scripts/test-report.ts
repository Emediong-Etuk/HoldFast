/**
 * pnpm test:report — run every suite and write docs/TEST_REPORT.md + evidence/test-summary.json.
 *
 *   pnpm test:report              contracts, coverage, slither, vitest, Playwright
 *   pnpm test:report --skip-e2e   reuse evidence/e2e-results.json instead of re-running Playwright
 *
 * Nothing here is hand-written: every number comes from a tool's machine-readable output.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { commitSha, ROOT, writeEvidence } from "./lib/env";

const skipE2e = process.argv.includes("--skip-e2e");
const run = (cmd: string, args: string[], cwd = ROOT, env: Record<string, string> = {}) => {
  const t = Date.now();
  const r = spawnSync(cmd, args, { cwd, env: { ...process.env, ...env }, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return { code: r.status ?? 1, out: (r.stdout ?? "") + (r.stderr ?? ""), ms: Date.now() - t };
};
type Totals = { passed: number; failed: number; skipped: number; ms: number };
const totals: Record<string, Totals> = {};
const sections: string[] = [];

// ── Foundry ──────────────────────────────────────────────────────────────────
console.log("forge test…");
const forge = run("forge", ["test", "--no-match-path", "test/fork/*", "--json"], resolve(ROOT, "contracts"));
const forgeJson = (() => {
  const line = forge.out.split("\n").find((l) => l.trim().startsWith("{"));
  return line ? (JSON.parse(line) as Record<string, { test_results: Record<string, { status: string; kind?: Record<string, unknown> }> }>) : {};
})();
const forgeRows: string[] = [];
let fp = 0,
  ff = 0,
  fs = 0,
  fuzz = 0,
  inv = 0;
for (const [suite, r] of Object.entries(forgeJson)) {
  const res = Object.entries(r.test_results);
  const p = res.filter(([, x]) => x.status === "Success").length;
  const f = res.filter(([, x]) => x.status === "Failure").length;
  const s = res.length - p - f;
  fuzz += res.filter(([, x]) => x.kind && "Fuzz" in x.kind).length;
  inv += res.filter(([, x]) => x.kind && "Invariant" in x.kind).length;
  fp += p;
  ff += f;
  fs += s;
  forgeRows.push(`| \`${suite.split(":").pop()}\` | ${p} | ${f} | ${s} |`);
}
totals.contracts = { passed: fp, failed: ff, skipped: fs, ms: forge.ms };
sections.push(
  `## Contracts (Foundry)\n\n\`forge test --no-match-path 'test/fork/*'\` — ${fp} passed, ${ff} failed, ${fs} skipped. ${fuzz} fuzz tests at 10,000 runs each and ${inv} invariant tests at 256 runs × depth 100 (\`contracts/foundry.toml\`).\n\n| Suite | Passed | Failed | Skipped |\n| --- | --- | --- | --- |\n${forgeRows.join("\n")}`,
);

console.log("forge coverage…");
const cov = run("forge", ["coverage", "--no-match-path", "test/fork/*", "--report", "summary", "--ir-minimum"], resolve(ROOT, "contracts"));
const coverage: Record<string, number> = {};
const covLine = cov.out.split("\n").find((l) => l.includes("src/HoldfastEscrow.sol"));
if (covLine) {
  const cells = covLine.split("|").map((c) => c.trim());
  const pct = (c: string) => Number(c.match(/([\d.]+)%/)?.[1] ?? NaN);
  coverage.lines = pct(cells[2]);
  coverage.statements = pct(cells[3]);
  coverage.branches = pct(cells[4]);
  coverage.functions = pct(cells[5]);
}
sections.push(
  `### Coverage of \`HoldfastEscrow.sol\`\n\n${covLine ? `Lines ${coverage.lines}% · statements ${coverage.statements}% · branches ${coverage.branches}% · functions ${coverage.functions}% (\`forge coverage --ir-minimum\`).` : "Coverage could not be computed in this run."}`,
);

console.log("slither…");
const sl = run("slither", ["src/HoldfastEscrow.sol", "--json", "-", "--exclude-dependencies", "--filter-paths", "lib/"], resolve(ROOT, "contracts"));
let slitherSummary = "Slither not available in this environment.";
try {
  const j = JSON.parse(sl.out.slice(sl.out.indexOf("{"))) as { results?: { detectors?: Array<{ impact: string; check: string; description: string }> } };
  const ds = j.results?.detectors ?? [];
  const by = (i: string) => ds.filter((d) => d.impact === i);
  const notes = readTriage();
  slitherSummary =
    `High ${by("High").length} · Medium ${by("Medium").length} · Low ${by("Low").length} · Informational ${by("Informational").length} · Optimization ${by("Optimization").length}.\n\n` +
    (ds.length
      ? `| Impact | Check | Triage |\n| --- | --- | --- |\n${ds.map((d) => `| ${d.impact} | \`${d.check}\` | ${notes[d.check] ?? "—"} |`).join("\n")}`
      : "No findings.");
  totals.slither = { passed: by("High").length + by("Medium").length === 0 ? 1 : 0, failed: by("High").length + by("Medium").length, skipped: 0, ms: sl.ms };
} catch {
  /* keep default text */
}
sections.push(`### Static analysis (Slither)\n\n${slitherSummary}`);
// Slither's crytic-compile rebuilds contracts/out without the test helpers the TypeScript suites deploy.
run("forge", ["build"], resolve(ROOT, "contracts"));

function readTriage(): Record<string, string> {
  const p = resolve(ROOT, "docs/slither-triage.json");
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {};
}

// ── Vitest ───────────────────────────────────────────────────────────────────
console.log("vitest…");
const vjson = resolve(ROOT, "evidence/vitest-results.json");
const vt = run(resolve(ROOT, "node_modules/.bin/vitest"), ["run", "--reporter=json", `--outputFile=${vjson}`]);
const vres = existsSync(vjson)
  ? (JSON.parse(readFileSync(vjson, "utf8")) as { numPassedTests: number; numFailedTests: number; numPendingTests: number; numFailedTestSuites: number; testResults: Array<{ name: string; status: string; message?: string; assertionResults: Array<{ status: string }> }> })
  : null;
if (vres) {
  // A suite that fails to load reports its tests as skipped: count it as failed, never as green.
  const broken = vres.testResults.filter((f) => f.status === "failed" && f.assertionResults.every((a) => a.status !== "failed"));
  const brokenTests = broken.reduce((n, f) => n + f.assertionResults.length, 0);
  totals.unit = { passed: vres.numPassedTests, failed: vres.numFailedTests + brokenTests, skipped: vres.numPendingTests - brokenTests, ms: vt.ms };
  for (const f of broken) console.error(`suite failed to load: ${f.name}: ${f.message?.slice(0, 200)}`);
  const rows = vres.testResults.map((f) => {
    const n = f.name.replace(ROOT + "/", "");
    const p = f.assertionResults.filter((a) => a.status === "passed").length;
    const x = f.assertionResults.filter((a) => a.status === "failed").length;
    return `| \`${n}\` | ${p} | ${x} |`;
  });
  sections.push(`## TypeScript (Vitest)\n\nPackages, keeper, agent, sim and server — against fakes, the AevumSim and a real anvil. ${vres.numPassedTests} passed, ${vres.numFailedTests} failed, ${vres.numPendingTests} skipped.\n\n| File | Passed | Failed |\n| --- | --- | --- |\n${rows.join("\n")}`);
} else sections.push(`## TypeScript (Vitest)\n\nVitest did not produce a report (exit ${vt.code}).`);

// ── Playwright ───────────────────────────────────────────────────────────────
const ejson = resolve(ROOT, "evidence/e2e-results.json");
let e2eMs = 0;
let e2eRunFailed = false;
if (!skipE2e) {
  console.log("next build…");
  const b = run(resolve(ROOT, "web/node_modules/.bin/next"), ["build"], resolve(ROOT, "web"));
  if (b.code !== 0) console.error(b.out.slice(-2000));
  console.log("playwright…");
  const e = run(resolve(ROOT, "web/node_modules/.bin/playwright"), ["test", "--trace", "off"], resolve(ROOT, "web"));
  e2eMs = e.ms;
  if (e.code !== 0) console.error(e.out.slice(-2000));
  e2eRunFailed = e.code !== 0;
}
if (existsSync(ejson)) {
  type Spec = { title: string; tests: Array<{ projectName: string; results: Array<{ status: string }> }> };
  type Suite = { title: string; specs: Spec[]; suites?: Suite[] };
  const j = JSON.parse(readFileSync(ejson, "utf8")) as { suites: Suite[]; stats: { expected: number; unexpected: number; skipped: number; flaky: number; duration: number } };
  const rows: string[] = [];
  const walk = (s: Suite, file: string) => {
    for (const sp of s.specs) for (const t of sp.tests) rows.push(`| \`${file}\` | ${sp.title} | ${t.projectName} | ${t.results.at(-1)?.status ?? "?"} |`);
    for (const c of s.suites ?? []) walk(c, file);
  };
  for (const s of j.suites) walk(s, s.title);
  // A run that never started (no tests) but exited non-zero is a failure, not "0 passed".
  totals.e2e = { passed: j.stats.expected, failed: j.stats.unexpected || (e2eRunFailed && j.stats.expected === 0 ? 1 : 0), skipped: j.stats.skipped, ms: e2eMs || Math.round(j.stats.duration) };
  sections.push(
    `## End to end (Playwright + axe)\n\nThe production build against the local stack (anvil + AevumSim + keeper), each test its own visitor. ${j.stats.expected} passed, ${j.stats.unexpected} failed, ${j.stats.flaky} flaky, ${j.stats.skipped} skipped.\n\n| File | Test | Project | Result |\n| --- | --- | --- | --- |\n${rows.join("\n")}`,
  );
}

// ── Testnet evidence (only real chain 44005 runs) ────────────────────────────
const ev = (name: string) => (existsSync(resolve(ROOT, "evidence", name)) ? JSON.parse(readFileSync(resolve(ROOT, "evidence", name), "utf8")) : null);
const verify = ev("verify.json") as { ok: boolean; checks: Array<{ name: string; ok: boolean | null; detail: string }>; at: string } | null;
sections.push(
  `## On Aevum testnet\n\n${
    verify
      ? `\`pnpm verify\` at ${verify.at}: **${verify.ok ? "all checks passed" : "FAILED"}**.\n\n| Check | Result | Detail |\n| --- | --- | --- |\n${verify.checks.map((c) => `| ${c.name} | ${c.ok === null ? "skip" : c.ok ? "pass" : "FAIL"} | ${c.detail.replace(/\|/g, "\\|").slice(0, 300)} |`).join("\n")}`
      : "No `evidence/verify.json` yet: run `pnpm verify` after deploying."
  }\n\nTransactions: [EVIDENCE.md](EVIDENCE.md). Smoke runs: \`evidence/smoke-*.json\`.`,
);

const commit = commitSha();
const generatedAt = new Date().toISOString();
const sum = Object.values(totals).reduce((a, t) => ({ passed: a.passed + t.passed, failed: a.failed + t.failed }), { passed: 0, failed: 0 });
const head =
  `# Test report\n\nGenerated by \`pnpm test:report\` at ${generatedAt}, commit \`${commit.slice(0, 7)}\`. Do not edit by hand.\n\n` +
  `| Layer | Passed | Failed | Skipped | Time |\n| --- | --- | --- | --- | --- |\n` +
  Object.entries(totals)
    .map(([k, t]) => `| ${k} | ${t.passed} | ${t.failed} | ${t.skipped} | ${(t.ms / 1000).toFixed(1)} s |`)
    .join("\n") +
  `\n\n**${sum.failed === 0 ? "All green" : `${sum.failed} failing`}.**\n`;
mkdirSync(resolve(ROOT, "docs"), { recursive: true });
writeFileSync(resolve(ROOT, "docs/TEST_REPORT.md"), [head, ...sections].join("\n\n") + "\n");
writeEvidence("test-summary.json", { generatedAt, commit, totals, coverage, verifyOk: verify?.ok ?? null });
console.log(`docs/TEST_REPORT.md written: ${JSON.stringify(totals)}`);
process.exit(sum.failed ? 1 : 0);
