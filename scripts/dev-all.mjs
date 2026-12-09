// pnpm dev:all — the whole stack locally in dev mode: anvil + AevumSim + keeper + `next dev`.
// Same as `pnpm local` (which runs scripts/local-stack.ts); kept for the brief's command name.
import { spawn } from "node:child_process";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const child = spawn(resolve(root, "node_modules/.bin/tsx"), [resolve(root, "scripts/local-stack.ts"), ...process.argv.slice(2)], { stdio: "inherit", cwd: root });
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 0));
