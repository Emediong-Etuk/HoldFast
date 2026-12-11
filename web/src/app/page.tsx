import Link from "next/link";
import { ArrowRight, Bot, Search, ShieldCheck, Store, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SoftZone } from "@/components/SoftZone";
import { LiveNumbers } from "@/components/LiveNumbers";
import { VideoSlot } from "@/components/VideoSlot";
import { PITCH_VIDEO } from "@/lib/videos";
import { AddrLink, TxLink } from "@/components/bits";
import { deployEvidence, lagSummary, testSummary } from "@/lib/evidence";
import { publicConfig } from "@/lib/publicConfig";

const DOCS = {
  consensus: "https://github.com/qday-io/qday-wiki/blob/main/knowledge/technical/05-protocol/02-consensus-settlement/index.md",
  payment: "https://github.com/qday-io/qday-wiki/blob/main/knowledge/technical/05-protocol/07-payment-protocol/index.md",
  kit: "https://github.com/qday-io/aevum-starter-kit/blob/main/contracts/src/Checkout.sol",
};
const fmt = (n: number) => n.toLocaleString("en-US");

export default function Home() {
  const lag = lagSummary();
  const tests = testSummary();
  const deploy = deployEvidence();
  const cfg = publicConfig();
  const testTotal = tests ? Object.values(tests.totals).reduce((a, t) => a + t.passed, 0) : null;
  const testFailed = tests ? Object.values(tests.totals).reduce((a, t) => a + t.failed, 0) : null;
  return (
    <div>
      <section className="shell pt-16 sm:pt-24" id="tour-hero">
        <p className="eyebrow">QDay Aevum · tUSD8 · Decentralized payments</p>
        <h1 className="mt-4 max-w-4xl text-4xl font-semibold leading-[1.05] sm:text-6xl">
          Paid is not settled.
          <br />
          <span className="text-muted">Holdfast shows you both.</span>
        </h1>
        <p className="mt-6 max-w-2xl text-lg text-fg-2">
          Stablecoin checkout and agent payments on Aevum. The money goes into a non-custodial escrow at the first block — <span className="text-soft-2">Paid</span>. It reaches the
          merchant only after Aevum&apos;s validators verify the batch — <span className="text-final-2">Settled</span>. Nothing in between is dressed up as final.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link href="/try">
              Try a payment, no wallet <ArrowRight />
            </Link>
          </Button>
          <Button asChild size="lg" variant="secondary">
            <Link href="/monitor#txh">
              <Search /> Check any transaction
            </Link>
          </Button>
          <Button asChild size="lg" variant="ghost">
            <Link href="/agents">
              <Bot /> Watch an agent pay
            </Link>
          </Button>
        </div>
        <div className="mt-12">
          <SoftZone />
        </div>
      </section>

      <section className="shell mt-20">
        <h2 className="text-2xl font-semibold sm:text-3xl">The problem, measured</h2>
        <p className="mt-3 max-w-3xl text-lg text-fg-2" id="problem">
          On QDay Aevum a tUSD8 payment shows &ldquo;Paid&rdquo; after one block (1–2 s), but{" "}
          <a href={DOCS.consensus} className="link">
            QDay&apos;s own consensus docs
          </a>{" "}
          say it can still be reorganized until M-of-N validators verify its batch —{" "}
          {lag ? (
            <>
              a gap we measured at <span className="text-soft-2">{fmt(lag.lagBlocks.p50)} blocks</span> (about {Math.round(lag.lagSeconds.p50 / 60)} min, p95 {Math.round(lag.lagSeconds.p95 / 60)} min) over{" "}
              {Math.round(lag.durationMin)} minutes of sampling
            </>
          ) : (
            "a gap our sampler measures live"
          )}{" "}
          — and although{" "}
          <a href={DOCS.payment} className="link">
            QDay&apos;s Payment Protocol
          </a>{" "}
          says merchants get funds only after that verification,{" "}
          <a href={DOCS.kit} className="link">
            the official starter kit
          </a>{" "}
          sends tUSD8 straight to the merchant at the first block, and the explorer shows only &ldquo;Success&rdquo;.
        </p>
        <p className="mt-2 text-sm text-muted">
          {lag ? (
            <>
              Source: <code className="font-mono">evidence/{lag.file}</code> ({fmt(lag.samples)} samples of <code className="font-mono">zkevm_*</code>, every 10 s
              {lag.timeToVerifiedSec ? `; ${lag.timeToVerifiedSec.n} blocks timed to Verified, p50 ${Math.round(lag.timeToVerifiedSec.p50 / 60)} min` : ""}). Live numbers below and on{" "}
              <Link href="/monitor" className="link">
                the monitor
              </Link>
              .
            </>
          ) : (
            <>Live numbers below and on the monitor.</>
          )}
        </p>
        <LiveNumbers />
      </section>

      <section className="shell mt-20 grid gap-4 md:grid-cols-3">
        {[
          { icon: Wallet, title: "Buyers", text: "Sign one gasless authorization for the exact amount, to the escrow only. Follow the receipt from Paid to Settled with a link for every step." },
          { icon: Store, title: "Merchants", text: "Set your own risk on-chain: deliver small orders at Paid, hold large ones for Settled. Balances split into settled and in-flight. Signed webhooks per stage." },
          { icon: Bot, title: "Agents", text: "HTTP 402 with a signed quote. The agent checks payee, chain, price and budget before signing — and refuses a hostile 402 outright." },
        ].map(({ icon: Icon, title, text }) => (
          <Card key={title}>
            <Icon className="size-5 text-final" />
            <h3 className="mt-3 text-lg font-semibold">{title}</h3>
            <p className="mt-2 text-sm text-fg-2">{text}</p>
          </Card>
        ))}
      </section>

      <section className="shell mt-20 grid items-start gap-8 lg:grid-cols-2">
        <div>
          <h2 className="text-2xl font-semibold sm:text-3xl">How it works</h2>
          <ol className="mt-6 space-y-5">
            {[
              ["Quote", "The merchant signs an EIP-712 quote: amount, order id, expiry. The link carries it; no account needed."],
              ["Pay", "The buyer signs EIP-3009 receiveWithAuthorization for exactly that amount to the escrow, with a nonce bound to the order. The relayer submits it; the escrow checks it received exactly the amount."],
              ["Watch", "Our finality engine reads Aevum's own zkevm_* RPC methods: batch, virtual batch, verified batch. A rollback is detected by block hash, and the watchtower re-submits the same signed payment."],
              ["Settle", "When the batch is verified, the merchant's keeper releases the funds. If the keeper vanishes, anyone can settle after 24 hours. There is no owner, admin, pause or upgrade."],
            ].map(([t, d], i) => (
              <li key={t} className="grid grid-cols-[32px_1fr] gap-3">
                <span className={`flex size-8 items-center justify-center rounded-full border font-mono text-sm ${i < 3 ? "border-soft-line text-soft-2" : "border-final-line text-final-2"}`}>{i + 1}</span>
                <div>
                  <p className="font-display font-medium">{t}</p>
                  <p className="text-sm text-fg-2">{d}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <VideoSlot {...PITCH_VIDEO} />
      </section>

      <section className="shell mt-20">
        <h2 className="text-2xl font-semibold sm:text-3xl">Starter kit vs Holdfast</h2>
        <div className="mt-6 overflow-x-auto rounded-xl border border-ink-700" tabIndex={0}>
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-ink-900 text-muted">
              <tr>
                <th className="px-4 py-3 font-medium"> </th>
                <th className="px-4 py-3 font-medium">Starter kit Checkout</th>
                <th className="px-4 py-3 font-medium">Holdfast</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-700">
              {[
                ["Where the money goes at block 1", "Straight to the merchant", "Into a non-custodial escrow (Paid)"],
                ["When the merchant is paid", "Immediately, before finality", "After the batch is verified (Settled)"],
                ["What the buyer sees", "\u201cSuccess\u201d", "Paid → Batched → Posted to L1 → Verified → Settled, each with an RPC link"],
                ["If a rollback drops the payment", "Lost; nobody notices", "Detected by block hash; the same signed payment is re-submitted"],
                ["Delivering goods", "Up to each app", "On-chain merchant policy: instant under a cap, otherwise at Settled"],
                ["Agents (HTTP 402)", "—", "Signed quotes, budget and allowlist checks, hostile-402 refusal"],
                ["Admin keys", "—", "None: no owner, pause, upgrade or sweep; anyone settles after 24 h"],
              ].map(([k, a, b]) => (
                <tr key={k}>
                  <th scope="row" className="px-4 py-3 font-medium text-fg-2">
                    {k}
                  </th>
                  <td className="px-4 py-3 text-muted">{a}</td>
                  <td className="px-4 py-3">{b}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="shell mt-20" aria-label="For judges">
        <div className="grid gap-3 rounded-xl border border-ink-700 bg-ink-900/60 p-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="eyebrow">Escrow (Aevum {cfg?.chainId ?? 44005})</p>
            <p className="mt-1 font-mono">{cfg ? <AddrLink address={cfg.escrow} /> : "not configured"}</p>
          </div>
          <div>
            <p className="eyebrow">Deploy</p>
            <p className="mt-1 font-mono">{deploy ? <TxLink hash={deploy.txHash} label={`block ${fmt(deploy.block)}`} /> : "pending"}</p>
            {deploy && <p className="text-muted">commit {deploy.commit.slice(0, 7)}</p>}
          </div>
          <div>
            <p className="eyebrow">Tests</p>
            <p className="mt-1">{testTotal !== null ? `${fmt(testTotal)} passing, ${testFailed} failing` : "run pnpm test:report"}</p>
            {tests?.coverage?.lines !== undefined && <p className="text-muted">contract coverage {tests.coverage.lines}% lines</p>}
          </div>
          <div>
            <p className="eyebrow">Evidence</p>
            <p className="mt-1">
              <Link href="/proof" className="link">
                Transactions, logs and the test report
              </Link>
            </p>
          </div>
        </div>
      </section>

      <section className="shell mt-20">
        <Card className="flex flex-col items-start gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-1 size-5 shrink-0 text-final" />
            <div>
              <p className="font-display text-lg font-semibold">Every claim links to a transaction, a block, an RPC call or a test.</p>
              <p className="text-sm text-muted">Deploy, real payments and settlements, rollback drills, coverage and the full test report.</p>
            </div>
          </div>
          <Button asChild variant="secondary">
            <Link href="/proof">
              See the proof <ArrowRight />
            </Link>
          </Button>
        </Card>
      </section>
    </div>
  );
}
