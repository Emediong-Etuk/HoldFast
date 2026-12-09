import Link from "next/link";
import { ArrowRight, Bot, ShieldCheck, Store, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SoftZone } from "@/components/SoftZone";
import { LiveNumbers } from "@/components/LiveNumbers";
import { VideoSlot } from "@/components/VideoSlot";

export default function Home() {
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
              Buy something with tUSD8 <ArrowRight />
            </Link>
          </Button>
          <Button asChild size="lg" variant="secondary">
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
        <h2 className="text-2xl font-semibold sm:text-3xl">Why this matters on Aevum</h2>
        <p className="mt-3 max-w-3xl text-fg-2">
          Aevum produces a block every second, but a block is only final once its batch is verified by M-of-N validators. We measured that gap at roughly an hour, arriving in bursts
          (see <Link href="/monitor">the monitor</Link>). A checkout that says &ldquo;done&rdquo; at the first block is telling a merchant something the chain has not promised yet.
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
        <VideoSlot src="/media/demo.mp4" title="Two-minute demo" />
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
