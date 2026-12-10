// Container entrypoint: runs the web server and the keeper as two processes that share DATA_DIR.
// Each process receives only its own key ("each process owns one key"): the keeper never sees the
// relayer, merchant or agent keys, and the web process never sees the keeper key.
// If either process exits, the other is stopped and the container exits (the host restarts it).
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const WEB_ONLY = ["RELAYER_PRIVATE_KEY", "DEMO_MERCHANT_PRIVATE_KEY", "AGENT_PRIVATE_KEY"];
const KEEPER_ONLY = ["KEEPER_PRIVATE_KEY"];
const envWithout = (drop) => Object.fromEntries(Object.entries(process.env).filter(([k]) => !drop.includes(k)));

const kids = [];
const start = (name, cmd, args, cwd, env) => {
  const c = spawn(cmd, args, { cwd, env, stdio: "inherit" });
  c.on("exit", (code, sig) => {
    console.error(JSON.stringify({ level: 50, app: "holdfast", msg: `${name} exited`, code, sig }));
    stop(code ?? 1);
  });
  kids.push(c);
};
let stopping = false;
const stop = (code) => {
  if (stopping) return;
  stopping = true;
  for (const k of kids) if (k.exitCode === null) k.kill("SIGTERM");
  setTimeout(() => process.exit(code), 5000).unref();
};
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => stop(0));

const web = resolve(root, "web/.next/standalone/web");
start("web", process.execPath, [resolve(web, "server.js")], web, { ...envWithout(KEEPER_ONLY), HOSTNAME: "0.0.0.0", PORT: process.env.PORT ?? "3000" });
if (process.env.KEEPER_DISABLED !== "1") {
  // The image ships the keeper bundled (pnpm build:keeper); from a checkout it runs from source.
  const bundle = resolve(root, "keeper/dist/keeper.mjs");
  if (existsSync(bundle)) start("keeper", process.execPath, [bundle], resolve(root, "keeper"), envWithout(WEB_ONLY));
  else start("keeper", resolve(root, "node_modules/.bin/tsx"), [resolve(root, "keeper/src/main.ts")], resolve(root, "keeper"), envWithout(WEB_ONLY));
}
