"use client";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, CircleDashed, FlaskConical } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardHint, CardTitle } from "@/components/ui/card";
import { AddrLink, ErrorNote, Stat, TxLink } from "@/components/bits";
import { api } from "@/lib/client/api";
import { useExplorer } from "@/lib/client/config";
import { ago, dur, n, short, tusd8 } from "@/lib/format";
import { nameOf, toneOf } from "@/lib/stages";
import { VideoSlot } from "@/components/VideoSlot";
import { PITCH_VIDEO, TECH_VIDEO } from "@/lib/videos";

interface Proof {
  escrow: string;
  token: string;
  chainId: number;
  explorer: string;
  deploy: { txHash?: string; block?: number; deployer?: string; commit?: string; bytecodeMatches?: boolean } | null;
  phase0: { gate?: string; measuredAt?: string } & Record<string, unknown> | null;
  tests: { totals?: Record<string, { passed: number; failed: number; skipped?: number }>; coverage?: Record<string, number>; generatedAt?: string; commit?: string } | null;
  latestSmoke: { ok?: boolean; at?: string; steps?: Array<{ name: string; ok: boolean; txHash?: string; detail?: string }> } | null;
  evidenceFiles: string[];
  paymentCounts: { total: number; paid: number; settled: number; refunded: number; reorged: number };
  payments: Array<{ merchant: string; orderId: string; amount: string; stage: string; paidTx: string; settleTx: string | null; paidAt: number | null; stageTimes: string }>;
  keeperLog: Array<{ t: number; action: string; data: Record<string, unknown> }>;
}

export function ProofClient() {
  const ex = useExplorer();
  const { data: p, error } = useQuery({ queryKey: ["proof"], queryFn: () => api<Proof>("/api/proof"), refetchInterval: 20_000 });
  const resubmits = p?.keeperLog.filter((k) => k.action.includes("resubmit")) ?? [];

  return (
    <div className="shell mt-10 space-y-6" id="tour-proof">
      <div>
        <p className="eyebrow">Evidence, not adjectives</p>
        <h1 className="mt-2 text-3xl font-semibold">Proof</h1>
        <p className="mt-2 max-w-3xl text-fg-2">Everything on this page is read from Aevum or from committed evidence files. If a claim has no link, treat it as unproven.</p>
      </div>
      <ErrorNote error={error} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Escrow" value={p ? <AddrLink address={p.escrow} /> : "…"} hint="no owner · no admin · no pause · no upgrade" />
        <Stat label="Deployed" value={p?.deploy?.txHash ? <TxLink hash={p.deploy.txHash} /> : "pending"} hint={p?.deploy?.block ? `block #${n(p.deploy.block)} · commit ${String(p.deploy.commit ?? "").slice(0, 7)}` : undefined} />
        <Stat label="Payments indexed" value={n(p?.paymentCounts.total)} tone="soft" hint={p ? `${p.paymentCounts.settled} settled after verification · ${p.paymentCounts.refunded} refunded` : undefined} />
        <Stat label="Watchtower re-submits" value={n(resubmits.length)} hint="identical signed payment after a rollback" />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardTitle className="flex items-center gap-2"><FlaskConical className="size-4 text-final" /> Tests</CardTitle>
          {p?.tests?.totals ? (
            <>
              <table className="mt-3 w-full text-sm">
                <tbody>
                  {Object.entries(p.tests.totals).map(([k, v]) => (
                    <tr key={k} className="border-t border-ink-700">
                      <td className="py-1.5">{k}</td>
                      <td className="num text-final-2">{v.passed} passed</td>
                      <td className={v.failed ? "text-alarm" : "text-muted"}>{v.failed} failed</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {p.tests.coverage && <CardHint className="mt-2">Contract coverage: {Object.entries(p.tests.coverage).map(([k, v]) => `${k} ${v}%`).join(" · ")}</CardHint>}
              <CardHint className="mt-1">Generated {p.tests.generatedAt} at commit {String(p.tests.commit ?? "").slice(0, 7)}. Full report: <Link href="/docs#tests">TEST_REPORT.md</Link>.</CardHint>
            </>
          ) : (
            <CardHint className="mt-2">The test summary is written by <code>pnpm test:report</code> and appears here once committed.</CardHint>
          )}
        </Card>
        <Card>
          <CardTitle>Latest live smoke test</CardTitle>
          {p?.latestSmoke?.steps ? (
            <>
              <p className="mt-2 text-sm">
                {p.latestSmoke.ok ? <Badge tone="final">passed</Badge> : <Badge tone="alarm">failed</Badge>}{" "}
                <span className="text-muted">
                  {p.latestSmoke.steps.filter((s) => s.ok).length} of {p.latestSmoke.steps.length} steps passed · run at {p.latestSmoke.at}
                </span>
              </p>
              <ul tabIndex={0} aria-label="Smoke test steps" className="mt-3 max-h-96 space-y-1.5 overflow-auto text-sm">
                {p.latestSmoke.steps.map((s, i) => (
                  <li key={`${i}-${s.name}`} className="flex flex-wrap items-center gap-x-2">
                    {s.ok ? <CheckCircle2 className="size-4 text-final" aria-label="passed" /> : <CircleDashed className="size-4 text-alarm" aria-label="failed" />}
                    <span className="flex-1">{s.name}</span>
                    {s.txHash && <TxLink hash={s.txHash} />}
                    {!s.ok && s.detail && <span className="w-full pl-6 text-xs text-alarm">{s.detail}</span>}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <CardHint className="mt-2">No smoke run recorded yet.</CardHint>
          )}
        </Card>
      </div>

      <Card>
        <CardTitle>Real payments on Aevum{p && p.paymentCounts.total > p.payments.length ? ` · latest ${p.payments.length} of ${p.paymentCounts.total}` : ""}</CardTitle>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="text-left font-mono text-[11px] uppercase tracking-wider text-muted">
                <th className="pb-2 font-normal">Order</th>
                <th className="pb-2 font-normal">Amount</th>
                <th className="pb-2 font-normal">Stage</th>
                <th className="pb-2 font-normal">Paid tx</th>
                <th className="pb-2 font-normal">Paid → Settled</th>
                <th className="pb-2 font-normal">Settle tx</th>
              </tr>
            </thead>
            <tbody>
              {p?.payments.map((x) => {
                const t = JSON.parse(x.stageTimes || "{}") as Record<string, number>;
                return (
                  <tr key={x.orderId} className="border-t border-ink-700">
                    <td className="py-1.5 font-mono text-xs"><Link href={`/receipt/${x.merchant}/${x.orderId}`}>{short(x.orderId, 8)}</Link></td>
                    <td className="num">{tusd8(x.amount)}</td>
                    <td><Badge tone={toneOf(x.stage)}>{nameOf(x.stage)}</Badge></td>
                    <td><TxLink hash={x.paidTx} /></td>
                    <td className="num text-xs">{t.SETTLED && t.PAID ? dur((t.SETTLED - t.PAID) / 1000) : "—"}</td>
                    <td><TxLink hash={x.settleTx} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <CardTitle>Keeper and relayer log</CardTitle>
        <ul tabIndex={0} aria-label="Keeper log" className="mt-3 max-h-80 space-y-1 overflow-auto font-mono text-xs">
          {p?.keeperLog.map((k, i) => (
            <li key={i} className="flex flex-wrap gap-x-3">
              <span className="text-muted">{ago(k.t)}</span>
              <span className="text-final-2">{k.action}</span>
              {typeof k.data.txHash === "string" && <a href={ex.tx(k.data.txHash)}>{short(k.data.txHash, 8)}</a>}
            </li>
          ))}
        </ul>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardTitle>Check it yourself, no keys</CardTitle>
          <pre tabIndex={0} className="mt-3 overflow-x-auto rounded-md bg-ink-950 p-3 font-mono text-xs">{`git clone --recurse-submodules https://github.com/emediong-etuk/holdfast
cd holdfast && pnpm install
pnpm verify            # no admin surface, token, conservation, settled-after-verified, evidence txs
pnpm verify:bytecode   # recompile and compare with eth_getCode`}</pre>
          <CardHint className="mt-2">Explorer source verification is down on Aevum testnet, so the bytecode check replaces it.</CardHint>
        </Card>
        <Card>
          <CardTitle>Honest limitations</CardTitle>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-fg-2">
            <li>The contract cannot see finality: <code>verifiedBatch</code> in <code>settle</code> is the settler&apos;s claim, audited off-chain by <code>pnpm verify</code>.</li>
            <li>Holdfast stops at Verified. The commitment to Abelian&apos;s PoW chain is not visible from the L2 RPC.</li>
            <li>Reorg handling is proven on a fork (the chaos test), not observed on testnet.</li>
            <li>Instant delivery at Paid risks a cancelled authorization; the exposure is bounded by the merchant&apos;s cap.</li>
            <li>The relayer and keeper are centralized but replaceable: anyone may relay, and anyone may settle 24 h after payment.</li>
            <li>Testnet only, single instance, SQLite. When Aevum&apos;s verifier falls hours behind, Settled waits that long.</li>
          </ul>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <VideoSlot {...PITCH_VIDEO} />
        <VideoSlot {...TECH_VIDEO} />
      </div>

      {p?.evidenceFiles.length ? (
        <CardHint>
          Evidence files in the repo: {p.evidenceFiles.map((f) => <code key={f} className="mr-2">{f}</code>)}
        </CardHint>
      ) : null}
    </div>
  );
}
