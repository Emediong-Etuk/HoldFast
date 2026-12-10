"use client";
import { AnimatePresence, motion } from "motion/react";
import { Bot, Play, ShieldAlert, Terminal } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHint, CardTitle } from "@/components/ui/card";
import { AddrLink, ErrorNote, TxLink } from "@/components/bits";
import { ApiError } from "@/lib/client/api";
import { useConfig } from "@/lib/client/config";
import { cn } from "@/lib/cn";
import { tusd8 } from "@/lib/format";

type Ev = Record<string, unknown> & { type: string };

function line(e: Ev): { text: string; tone: string; tx?: string } {
  switch (e.type) {
    case "start": return { text: `agent ${String(e.agent).slice(0, 10)}… budget ${tusd8(String(e.budget))} tUSD8, max ${tusd8(String(e.maxPerCall))}/call`, tone: "text-muted" };
    case "call": return { text: `— call ${e.n} —`, tone: "text-faint" };
    case "request": return { text: `→ GET ${new URL(String(e.url)).pathname}`, tone: "text-fg-2" };
    case "402": return { text: `← 402 Payment Required: ${e.amount} tUSD8 to the escrow; delivery ${e.delivery}`, tone: "text-fg-2" };
    case "refused": return { text: `✗ refused: ${(e.reasons as string[]).join("; ")}`, tone: "text-alarm" };
    case "signed": return { text: "✎ checks passed (payee, chain, token, nonce, price, budget) → signed EIP-3009 locally", tone: "text-fg-2" };
    case "paid": return { text: `● Paid, in escrow (${e.stage})`, tone: "text-soft-2", tx: String(e.txHash ?? "") };
    case "waiting": return { text: `… held until Settled; stage ${e.stage}, retry in ${e.retryAfterSec}s${e.hold ? ` · ${e.hold}` : ""}`, tone: "text-soft-2" };
    case "delivered": return { text: `✓ 200 OK at ${e.stage} (${e.tier}), ${e.bytes} bytes`, tone: "text-final-2", tx: String(e.txHash ?? "") };
    case "result": return e.ok ? { text: `  ${String(e.preview).slice(0, 160)}…`, tone: "text-muted" } : { text: `stopped: ${e.reason} ${e.detail}`, tone: "text-alarm" };
    case "rejected": return { text: `✗ server rejected: ${e.error}`, tone: "text-alarm" };
    case "end": return { text: `spent ${tusd8(String(e.spent))} tUSD8`, tone: "text-muted" };
    default: return { text: JSON.stringify(e), tone: "text-muted" };
  }
}

const HOSTILE = [
  ["payTo swapped to an attacker address", "payTo … is not the pinned escrow"],
  ["price above the agent's max-per-call", "price exceeds max-per-call"],
  ["EIP-712 domain of another token", "EIP-712 domain is not tUSD8 on Aevum"],
  ["nonce of another order (replay)", "authorization nonce is not the per-order nonce"],
  ["arbitrary text offered as the delivery message", "deliverMessage is not the Holdfast delivery message"],
  ["forged merchant signature", "merchant signature does not recover to the merchant"],
  ["wrong chain id", "chainId … is not the pinned 44005"],
] as const;

export function AgentsClient() {
  const cfg = useConfig();
  const [events, setEvents] = useState<Ev[]>([]);
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [origin, setOrigin] = useState("https://…");
  useEffect(() => setOrigin(window.location.origin), []);

  async function run(topic: "pulse" | "dataset") {
    setEvents([]);
    setErr(null);
    setRunning(true);
    try {
      const res = await fetch("/api/agent/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ topic, calls: 3 }) });
      if (!res.ok || !res.body) {
        const b = await res.json().catch(() => ({}));
        throw new ApiError(res.status, b.error ?? "error", b.message ?? `HTTP ${res.status}`, b.hint);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const l of lines) if (l.trim()) setEvents((x) => [...x, JSON.parse(l)]);
      }
    } catch (e) {
      setErr(e);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="shell mt-10 space-y-6" id="tour-agents">
      <div>
        <p className="eyebrow">HTTP 402 · scheme holdfast-exact · real tUSD8</p>
        <h1 className="mt-2 text-3xl font-semibold">Agents pay per call. Safely.</h1>
        <p className="mt-2 max-w-3xl text-fg-2">
          <code>GET /api/agent/data/pulse</code> answers <strong>402</strong> with a signed quote, the EIP-3009 typed data and the merchant&apos;s on-chain policy. The agent checks it against
          values it pinned itself, signs locally, and retries with <code>X-PAYMENT</code>. Small calls are served at Paid while the payer&apos;s unsettled total stays under the merchant&apos;s per-payer cap; past the cap, and for the dataset, the call waits for Settled with <code>202 + Retry-After</code> and says why. While Aevum&apos;s verifier is stalled nothing settles, so a busy payer such as this demo agent reaches its cap and its calls are held: the exposure limit doing its job.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle className="flex items-center gap-2">
              <Terminal className="size-4 text-final" /> Live run
            </CardTitle>
            <div className="flex gap-2">
              <Button onClick={() => run("pulse")} disabled={running || !cfg?.agent}>
                <Play /> 3 × pulse (0.01)
              </Button>
              <Button variant="secondary" onClick={() => run("dataset")} disabled={running || !cfg?.agent}>
                <Bot /> dataset (0.50)
              </Button>
            </div>
          </div>
          {cfg?.agent && (
            <CardHint className="mt-2">
              Demo agent <AddrLink address={cfg.agent} /> runs the same code as <code>pnpm agent run</code>. One run per visitor per two minutes.
            </CardHint>
          )}
          <div tabIndex={0} role="log" aria-label="Agent run output" className="mt-4 h-96 overflow-auto rounded-xl border border-ink-700 bg-ink-950 p-3 font-mono text-[12px] leading-relaxed" aria-live="polite">
            {events.length === 0 && !running && <p className="text-faint">$ pnpm agent run --budget 0.05 --max-per-call 0.02 --calls 3</p>}
            <AnimatePresence initial={false}>
              {events.map((e, i) => {
                const l = line(e);
                return (
                  <motion.p key={i} initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0 }} className={cn("whitespace-pre-wrap", l.tone)}>
                    {l.text} {l.tx && /^0x[0-9a-f]{64}$/i.test(l.tx) ? <TxLink hash={l.tx} /> : null}
                  </motion.p>
                );
              })}
            </AnimatePresence>
            {running && <p className="animate-pulse-soft text-faint">▍</p>}
          </div>
          <div className="mt-3">
            <ErrorNote error={err} />
          </div>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardTitle className="flex items-center gap-2">
              <ShieldAlert className="size-4 text-alarm" /> Hostile 402s it refuses
            </CardTitle>
            <CardHint className="mt-1">Each case is a test in agent/test/agent.test.ts; in every one the agent signs nothing and spends nothing.</CardHint>
            <ul className="mt-4 space-y-2 text-sm">
              {HOSTILE.map(([a, b]) => (
                <li key={a} className="rounded-lg border border-ink-700 bg-ink-850 p-2">
                  <span className="text-fg-2">{a}</span>
                  <span className="block font-mono text-[11px] text-alarm">✗ {b}</span>
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <CardTitle>Run it yourself</CardTitle>
            <pre tabIndex={0} aria-label="Commands" className="mt-3 overflow-x-auto rounded-lg bg-ink-950 p-3 text-[12px] text-fg-2">{`export AGENT_PRIVATE_KEY=0x…   # a fresh key with a little tUSD8
export ESCROW_ADDRESS=${cfg?.escrow ?? "0x…"}
pnpm agent run --budget 0.10 --max-per-call 0.02 --calls 3 \\
  --url ${origin}
pnpm agent status <txHash>`}</pre>
          </Card>
        </div>
      </div>
    </div>
  );
}
