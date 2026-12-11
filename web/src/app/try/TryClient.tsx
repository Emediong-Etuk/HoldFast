"use client";
import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { Droplets, ExternalLink, FileText, KeyRound, Radio, RefreshCw, Wallet } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { erc20Abi } from "viem";
import { usePublicClient } from "wagmi";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHint, CardTitle } from "@/components/ui/card";
import { AddrLink, ErrorNote, TxLink } from "@/components/bits";
import { Delivery } from "@/components/Delivery";
import { EvidenceList, Ladder } from "@/components/Ladder";
import { PayFlow, type AuthWindow, type PaidResult, type SignedQuoteJson } from "@/components/PayFlow";
import { api, post } from "@/lib/client/api";
import { burnerSigner, useWalletSigner, type Signer } from "@/lib/client/signer";
import { forgetBurner, loadBurner, newBurner } from "@/lib/client/burner";
import { useConfig } from "@/lib/client/config";
import { useOrder } from "@/lib/client/hooks";
import { cn } from "@/lib/cn";
import { tusd8 } from "@/lib/format";
import { nameOf, STAGE_META, type LadderStage } from "@/lib/stages";

interface Product {
  id: "pulse" | "license" | "dataset";
  title: string;
  blurb: string;
  price: string;
  delivery: "instant-if-policy" | "on-settled";
}
const ICON = { pulse: Radio, license: KeyRound, dataset: FileText } as const;
const PAID_KEY = "holdfast:last-order";

export function TryClient() {
  const cfg = useConfig();
  const pub = usePublicClient();
  const products = useQuery({ queryKey: ["products"], queryFn: () => api<{ products: Product[] }>("/api/demo/quote") });
  const [productId, setProductId] = useState<Product["id"]>("pulse");
  const product = products.data?.products.find((p) => p.id === productId);

  const [mode, setMode] = useState<"burner" | "wallet">("burner");
  const [burner, setBurner] = useState<ReturnType<typeof loadBurner>>(null);
  useEffect(() => setBurner(loadBurner()), []);
  const wallet = useWalletSigner();
  const signer: Signer | null = mode === "burner" ? (burner ? burnerSigner(burner) : null) : wallet;

  const balance = useQuery({
    queryKey: ["bal", signer?.address, cfg?.token],
    enabled: Boolean(signer && pub && cfg),
    queryFn: () => pub!.readContract({ address: cfg!.token, abi: erc20Abi, functionName: "balanceOf", args: [signer!.address] }),
    refetchInterval: 4000,
  });

  const [drip, setDrip] = useState<{ txHash: string } | null>(null);
  const [dripErr, setDripErr] = useState<unknown>(null);
  const [dripping, setDripping] = useState(false);
  async function getFunds() {
    if (!signer) return;
    setDripping(true);
    setDripErr(null);
    try {
      setDrip(await post<{ txHash: string }>("/api/demo/drip", { address: signer.address, product: productId }));
    } catch (e) {
      setDripErr(e);
    } finally {
      setDripping(false);
    }
  }

  const quote = useQuery({
    queryKey: ["quote", productId, signer?.address],
    enabled: Boolean(signer),
    queryFn: () => post<{ signedQuote: SignedQuoteJson; link: string; authWindow: AuthWindow }>("/api/demo/quote", { product: productId, payer: signer!.address }),
    staleTime: 10 * 60_000,
  });

  const [paid, setPaid] = useState<PaidResult | null>(null);
  useEffect(() => {
    try {
      const v = sessionStorage.getItem(PAID_KEY);
      if (v) setPaid(JSON.parse(v));
    } catch {}
  }, []);
  const onPaid = (r: PaidResult) => {
    setPaid(r);
    try {
      sessionStorage.setItem(PAID_KEY, JSON.stringify(r));
    } catch {}
  };
  const order = useOrder(paid?.merchant ?? "", paid?.orderId ?? "", Boolean(paid));
  const price = product ? BigInt(product.price) : 0n;
  const enough = balance.data !== undefined && balance.data >= price;

  const reset = () => {
    setPaid(null);
    setDrip(null);
    try {
      sessionStorage.removeItem(PAID_KEY);
    } catch {}
    quote.refetch();
  };

  return (
    <div className="shell mt-10">
      <p className="eyebrow">Live on Aevum testnet · real tUSD8</p>
      <h1 className="mt-2 text-3xl font-semibold sm:text-4xl">Buy something. Watch it settle.</h1>
      <p className="mt-3 max-w-2xl text-fg-2">
        A burner wallet is made in this tab. We drip it exactly one price of tUSD8, you sign one authorization, and the payment goes into the escrow. Then watch the
        ladder: amber while the block can still roll back, teal once validators verify it.
      </p>

      <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_1.1fr]">
        <div className="space-y-6">
          <Card id="tour-products">
            <CardTitle>1 · Pick a product</CardTitle>
            <div className="mt-4 grid gap-3">
              {products.isLoading && <p className="text-sm text-muted">Loading the store…</p>}
              <ErrorNote error={products.error} />
              {products.data?.products.map((p) => {
                const Icon = ICON[p.id];
                const active = p.id === productId;
                return (
                  <button
                    key={p.id}
                    onClick={() => !paid && setProductId(p.id)}
                    disabled={Boolean(paid)}
                    aria-pressed={active}
                    className={cn("flex items-start gap-3 rounded-xl border p-3 text-left transition-colors", active ? "border-final-line bg-final-bg/60" : "border-ink-700 bg-ink-850 hover:border-ink-500", paid && !active && "opacity-40")}
                  >
                    <Icon className={cn("mt-0.5 size-5 shrink-0", active ? "text-final" : "text-muted")} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="font-display font-medium">{p.title}</span>
                        <span className="num font-mono text-sm">{tusd8(p.price)} tUSD8</span>
                      </span>
                      <span className="block text-sm text-muted">{p.blurb}</span>
                      <span className="mt-1 block">
                        {p.delivery === "on-settled" ? <Badge tone="final">delivered at Settled</Badge> : <Badge tone="soft">instant at Paid (policy)</Badge>}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </Card>

          <Card>
            <div className="flex items-center justify-between gap-3">
              <CardTitle>2 · Wallet</CardTitle>
              <div className="flex rounded-lg border border-ink-600 p-0.5 text-sm" role="tablist" aria-label="Wallet type">
                {(["burner", "wallet"] as const).map((m) => (
                  <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={cn("rounded-md px-3 py-1", mode === m ? "bg-ink-700 text-fg" : "text-muted")}>
                    {m === "burner" ? "Demo burner" : "My wallet"}
                  </button>
                ))}
              </div>
            </div>
            {mode === "burner" ? (
              <div className="mt-4 space-y-3">
                {!burner ? (
                  <Button onClick={() => setBurner(newBurner())} variant="secondary">
                    <Wallet /> Create a demo wallet in this tab
                  </Button>
                ) : (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    <span className="text-muted">Burner</span>
                    <AddrLink address={burner.address} />
                    <button className="text-xs text-muted underline" onClick={() => (forgetBurner(), setBurner(null), reset())}>
                      discard
                    </button>
                  </div>
                )}
                <CardHint>The key is generated here and kept in sessionStorage. It never reaches our server and is gone when you close the tab.</CardHint>
              </div>
            ) : (
              <div className="mt-4 space-y-2">
                <ConnectButton showBalance={false} chainStatus="full" />
                <CardHint>Any wallet with tUSD8 on Aevum works. You will sign typed data; no gas needed.</CardHint>
              </div>
            )}
            {signer && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink-700 bg-ink-850 p-3">
                <div>
                  <p className="eyebrow">tUSD8 balance</p>
                  <p className="num font-display text-xl">{balance.data !== undefined ? tusd8(balance.data) : "…"}</p>
                </div>
                {mode === "burner" && !enough && !paid && (
                  <Button onClick={getFunds} disabled={dripping || Boolean(drip)} variant="soft">
                    <Droplets /> {drip ? "Funds on the way…" : dripping ? "Sending…" : `Get ${product ? tusd8(product.price) : ""} demo tUSD8`}
                  </Button>
                )}
              </div>
            )}
            {drip && (
              <p className="mt-2 text-xs text-muted">
                Drip <TxLink hash={drip.txHash} />
              </p>
            )}
            <div className="mt-2">
              <ErrorNote error={dripErr} />
            </div>
          </Card>

          <Card>
            <CardTitle>3 · Pay</CardTitle>
            <div className="mt-4">
              {!signer && <CardHint>Create a demo wallet or connect yours first.</CardHint>}
              {signer && quote.data && !paid && <PayFlow signedQuote={quote.data.signedQuote} authWindow={quote.data.authWindow} signer={signer} onPaid={onPaid} disabled={!enough} />}
              {signer && !enough && !paid && balance.data !== undefined && <CardHint className="mt-2">Waiting for {product ? tusd8(product.price) : ""} tUSD8 in the wallet.</CardHint>}
              <ErrorNote error={quote.error} />
              {paid && (
                <div className="space-y-3">
                  <p className="text-sm text-fg-2">
                    Payment sent: <TxLink hash={paid.txHash} />
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button asChild variant="secondary" size="sm">
                      <Link href={`/receipt/${paid.merchant}/${paid.orderId}`}>
                        Open the receipt <ExternalLink />
                      </Link>
                    </Button>
                    <Button variant="ghost" size="sm" onClick={reset}>
                      <RefreshCw /> New order
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </Card>
        </div>

        <div className="lg:sticky lg:top-20 lg:self-start">
          <Card className="min-h-80">
            <div className="flex items-center justify-between">
              <CardTitle>Finality ladder</CardTitle>
              {order.data && <Badge tone={STAGE_META[order.data.stage as LadderStage]?.tone ?? "neutral"}>{nameOf(order.data.stage)}</Badge>}
            </div>
            {!paid ? (
              <div className="mt-4">
                <Ladder stage="none" compact />
                <CardHint className="mt-4">Pay to light this up. Every step links to the block, batch or RPC call that proves it.</CardHint>
              </div>
            ) : (
              <motion.div className="mt-4 space-y-5" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                <Ladder
                  stage={order.data?.stage ?? "PENDING"}
                  stageTimes={order.data?.stageTimes}
                  finality={order.data?.finality}
                  paidTx={order.data?.txs.paid ?? paid.txHash}
                  settleTx={order.data?.txs.settle}
                  etaSec={order.data?.etaToVerifiedSec}
                  resubmits={order.data?.relay?.resubmits}
                />
                <ErrorNote error={order.error} />
                <Delivery merchant={paid.merchant} orderId={paid.orderId} signer={signer} stage={order.data?.stage ?? "PENDING"} />
                <EvidenceList finality={order.data?.finality} />
              </motion.div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
