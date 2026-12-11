"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link2, LogIn, Plus, Send, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { createSiweMessage } from "viem/siwe";
import { usePublicClient } from "wagmi";
import { encodeSignedQuote, memoHashOf, parseTusd8, policyTypedData, quoteTypedData, randomOrderId, ZERO_ADDRESS } from "@holdfast/quotes";
import { holdfastEscrowAbi } from "@aevum-kit/aevum";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHint, CardTitle } from "@/components/ui/card";
import { AddrLink, CopyButton, ErrorNote, Stat, TxLink } from "@/components/bits";
import { api, post } from "@/lib/client/api";
import { useConfig } from "@/lib/client/config";
import { useWalletSigner } from "@/lib/client/signer";
import { ago, dur, short, tusd8 } from "@/lib/format";
import { nameOf, toneOf } from "@/lib/stages";

interface OrdersView {
  merchant: string;
  balances: { paidInFlight: string; settledToYou: string; settledCount: number; walletBalance: string };
  policy: { keeper: string; minHoldSeconds: number; settleStage: number; instantDeliveryMax: string; maxUnsettledPerPayer: string };
  orders: Array<{ orderId: string; payer: string; amount: string; state: string; stage: string; paidTx: string; settleTx: string | null; paidAt: number | null }>;
}
const input = "h-10 w-full rounded-lg border border-ink-600 bg-ink-950 px-3 text-sm";

export function MerchantClient() {
  const cfg = useConfig();
  const signer = useWalletSigner();
  const [merchant, setMerchant] = useState("");
  useEffect(() => {
    if (!merchant) setMerchant(signer?.address ?? cfg?.demoMerchant ?? "");
  }, [signer?.address, cfg?.demoMerchant, merchant]);
  const valid = /^0x[0-9a-fA-F]{40}$/.test(merchant);
  const view = useQuery({ queryKey: ["merchant", merchant], enabled: valid, queryFn: () => api<OrdersView>(`/api/merchant/orders?merchant=${merchant}`), refetchInterval: 8000 });
  const isOwner = Boolean(signer && valid && signer.address.toLowerCase() === merchant.toLowerCase());

  return (
    <div className="shell mt-10 space-y-6" id="tour-merchant">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Merchant console</p>
          <h1 className="mt-2 text-3xl font-semibold">Know what is yours, and when.</h1>
        </div>
        <div className="w-full max-w-md">
          <label htmlFor="m" className="eyebrow">Merchant address</label>
          <input id="m" className={`${input} mt-1 font-mono`} value={merchant} onChange={(e) => setMerchant(e.target.value.trim())} placeholder="0x…" />
        </div>
      </div>
      <ErrorNote error={view.error} />
      {view.data && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Stat label="Settled to you" value={`${tusd8(view.data.balances.settledToYou)}`} tone="final" hint={`${view.data.balances.settledCount} payment${view.data.balances.settledCount === 1 ? "" : "s"} released to you by the escrow (Settled events)`} />
          <Stat label="Paid · in flight" value={`${tusd8(view.data.balances.paidInFlight)}`} tone="soft" hint="in escrow (unsettledOf), waiting for verification" />
          <Stat label="In your wallet" value={`${tusd8(view.data.balances.walletBalance)}`} hint="tUSD8 balanceOf: any source, not only Holdfast" />
          <Stat label="Settle at" value={view.data.policy.settleStage === 3 ? "Verified" : "Posted to L1"} hint={`min hold ${dur(view.data.policy.minHoldSeconds)}`} />
          <Stat label="Keeper" value={<AddrLink address={view.data.policy.keeper} />} hint="settles your orders; anyone can after 24 h" />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardTitle>Orders</CardTitle>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="text-left font-mono text-[11px] uppercase tracking-wider text-muted">
                  <th className="pb-2 font-normal">Order</th>
                  <th className="pb-2 font-normal">Amount</th>
                  <th className="pb-2 font-normal">Stage</th>
                  <th className="pb-2 font-normal">Paid</th>
                  <th className="pb-2 font-normal">Settle tx</th>
                </tr>
              </thead>
              <tbody>
                {view.data?.orders.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-muted">No orders yet. <Link href="/try">Make one</Link>.</td>
                  </tr>
                )}
                {view.data?.orders.map((o) => (
                  <tr key={o.orderId} className="border-t border-ink-700">
                    <td className="py-2 font-mono text-xs"><Link href={`/receipt/${view.data!.merchant}/${o.orderId}`}>{short(o.orderId, 8)}</Link></td>
                    <td className="num">{tusd8(o.amount)}</td>
                    <td><Badge tone={toneOf(o.stage)}>{nameOf(o.stage)}</Badge></td>
                    <td className="text-xs text-muted">{o.paidAt ? ago(o.paidAt * 1000) : "—"}</td>
                    <td><TxLink hash={o.settleTx} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <div className="space-y-6">
          <PaymentLink />
          {view.data && <PolicyEditor merchant={merchant} current={view.data.policy} isOwner={isOwner} onDone={() => view.refetch()} />}
        </div>
      </div>
      <Webhooks />
    </div>
  );
}

function PaymentLink() {
  const cfg = useConfig();
  const signer = useWalletSigner();
  const [amount, setAmount] = useState("1.00");
  const [item, setItem] = useState("Invoice #1");
  const [link, setLink] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  async function make() {
    if (!signer || !cfg) return;
    setErr(null);
    try {
      const memo = { item: item.slice(0, 80), price: amount };
      const quote = { merchant: signer.address, orderId: randomOrderId(), amount: parseTusd8(amount), payer: ZERO_ADDRESS, validUntil: BigInt(Math.floor(Date.now() / 1000) + 7 * 86400), memoHash: memoHashOf(memo) };
      const merchantSig = await signer.signTypedData(quoteTypedData(cfg.chainId, cfg.escrow, quote));
      setLink(`${window.location.origin}/pay#q=${encodeSignedQuote({ quote, merchantSig, memo, chainId: cfg.chainId, escrow: cfg.escrow })}`);
    } catch (e) {
      setErr(e);
    }
  }
  return (
    <Card>
      <CardTitle className="flex items-center gap-2"><Link2 className="size-4 text-final" /> Payment link</CardTitle>
      <CardHint className="mt-1">Signed by your wallet (EIP-712). No account, no server state: the link is the quote.</CardHint>
      <div className="mt-3 grid grid-cols-[1fr_120px] gap-2">
        <input aria-label="Item" className={input} value={item} onChange={(e) => setItem(e.target.value)} />
        <input aria-label="Amount in tUSD8" className={`${input} font-mono`} value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      <Button className="mt-3" variant="secondary" onClick={make} disabled={!signer}>
        {signer ? "Sign link" : "Connect your wallet first"}
      </Button>
      {link && (
        <p className="mt-3 flex items-center gap-1 break-all rounded-lg bg-ink-950 p-2 font-mono text-[11px] text-fg-2">
          {link.slice(0, 80)}… <CopyButton value={link} label="Copy payment link" />
        </p>
      )}
      <div className="mt-2"><ErrorNote error={err} /></div>
    </Card>
  );
}

function PolicyEditor({ merchant, current, isOwner, onDone }: { merchant: string; current: OrdersView["policy"]; isOwner: boolean; onDone: () => void }) {
  const cfg = useConfig();
  const signer = useWalletSigner();
  const pub = usePublicClient();
  const [p, setP] = useState({ keeper: current.keeper, minHold: String(current.minHoldSeconds), stage: String(current.settleStage), instant: tusd8(current.instantDeliveryMax, 2), cap: tusd8(current.maxUnsettledPerPayer, 2) });
  const [tx, setTx] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  async function save() {
    if (!signer || !cfg || !pub) return;
    setErr(null);
    try {
      const policy = { keeper: p.keeper as `0x${string}`, minHoldSeconds: Number(p.minHold), settleStage: Number(p.stage) as 2 | 3, instantDeliveryMax: parseTusd8(p.instant), maxUnsettledPerPayer: parseTusd8(p.cap) };
      // Aevum's public RPC is a pool of nodes at different heights; the nonce only grows, so take the highest read.
      const reads = await Promise.all([0, 1, 2].map(() => pub.readContract({ address: cfg.escrow, abi: holdfastEscrowAbi, functionName: "policyNonce", args: [signer.address] }).catch(() => -1n)));
      const nonce = reads.reduce((a, b) => (b > a ? b : a), -1n);
      if (nonce < 0n) throw new Error("Could not read the policy nonce from Aevum. Try again.");
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 1800);
      const signature = await signer.signTypedData(policyTypedData(cfg.chainId, cfg.escrow, signer.address, policy, nonce, deadline));
      const r = await post<{ txHash: string }>("/api/relay/policy", { merchant: signer.address, policy: { ...policy, instantDeliveryMax: policy.instantDeliveryMax.toString(), maxUnsettledPerPayer: policy.maxUnsettledPerPayer.toString() }, deadline: deadline.toString(), signature });
      setTx(r.txHash);
      setTimeout(onDone, 4000);
    } catch (e) {
      setErr(e);
    }
  }
  const f = (k: keyof typeof p, label: string, hint: string) => (
    <label className="block text-sm">
      <span className="text-fg-2">{label}</span>
      <input className={`${input} mt-1 font-mono`} value={p[k]} onChange={(e) => setP({ ...p, [k]: e.target.value })} disabled={!isOwner} />
      <span className="text-xs text-muted">{hint}</span>
    </label>
  );
  return (
    <Card>
      <CardTitle>Delivery policy (on-chain)</CardTitle>
      <CardHint className="mt-1">{isOwner ? "Sign once; our relayer pays the gas (setPolicyWithSig)." : `Read-only: connect ${short(merchant)} to edit.`}</CardHint>
      <div className="mt-3 space-y-3">
        {f("instant", "Instant delivery up to (tUSD8)", "orders up to this unlock at Paid — you accept the soft-zone risk")}
        {f("cap", "Max unsettled per payer (tUSD8)", "a payer's open exposure before everything waits for Settled")}
        {f("minHold", "Minimum hold (seconds)", "before the keeper may settle")}
        {f("stage", "Settle at stage (3 = Verified, 2 = Posted to L1)", "Verified is the honest default")}
        {f("keeper", "Keeper address", "who settles for you")}
      </div>
      {isOwner && (
        <Button className="mt-4" onClick={save}>
          <Send /> Sign &amp; save policy
        </Button>
      )}
      {tx && <p className="mt-2 text-sm">Policy tx <TxLink hash={tx} /></p>}
      <div className="mt-2"><ErrorNote error={err} /></div>
    </Card>
  );
}

interface WebhooksView {
  merchant: string;
  endpoints: Array<{ id: string; url: string; secret: string; events: string; createdAt: number }>;
  deliveries: Array<{ id: number; eventId: string; type: string; status: string; attempts: number; lastStatus: number | null; lastError: string | null; createdAt: number }>;
  events: string[];
}

function Webhooks() {
  const cfg = useConfig();
  const signer = useWalletSigner();
  const qc = useQueryClient();
  // Ask who is signed in first, so a visitor without a session never triggers a 401.
  const session = useQuery({ queryKey: ["merchant-session"], queryFn: () => api<{ address: string | null }>("/api/merchant/session"), retry: false });
  const authed = Boolean(session.data?.address);
  const wh = useQuery({ queryKey: ["webhooks"], queryFn: () => api<WebhooksView>("/api/merchant/webhooks"), retry: false, enabled: authed });
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const signIn = useMutation({
    mutationFn: async () => {
      if (!signer || !cfg) throw new Error("Connect your merchant wallet first.");
      const { nonce } = await api<{ nonce: string }>("/api/merchant/siwe");
      const message = createSiweMessage({ address: signer.address, chainId: cfg.chainId, domain: window.location.host, nonce, uri: window.location.origin, version: "1", statement: "Sign in to manage Holdfast webhooks.", issuedAt: new Date() });
      const signature = await signer.signMessage(message);
      await post("/api/merchant/siwe", { message, signature });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["merchant-session"] }),
  });
  const add = useMutation({
    mutationFn: () => post<{ secret: string }>("/api/merchant/webhooks", { url, events: "*" }),
    onSuccess: (r) => (setSecret(r.secret), setUrl(""), qc.invalidateQueries({ queryKey: ["webhooks"] })),
  });
  const del = useMutation({ mutationFn: (id: string) => api(`/api/merchant/webhooks?id=${id}`, { method: "DELETE" }), onSuccess: () => qc.invalidateQueries({ queryKey: ["webhooks"] }) });
  const test = useMutation({ mutationFn: () => post("/api/merchant/webhooks/test", {}), onSuccess: () => qc.invalidateQueries({ queryKey: ["webhooks"] }) });

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle>Webhooks</CardTitle>
          <CardHint>HMAC-signed (<code>Holdfast-Signature: t=…,v1=…</code>), retried with backoff for 24 h. Events: payment.paid, .batched, .virtualized, .verified, .settled, .reorged, .resubmitted, .cancelled.</CardHint>
        </div>
        {!authed && (
          <Button onClick={() => signIn.mutate()} disabled={!signer || signIn.isPending}>
            <LogIn /> {signer ? "Sign in with Ethereum" : "Connect wallet to sign in"}
          </Button>
        )}
      </div>
      <ErrorNote error={signIn.error ?? add.error ?? del.error ?? test.error} />
      {authed && wh.data && (
        <div className="mt-4 space-y-4">
          <p className="text-sm text-muted">Signed in as <AddrLink address={wh.data.merchant} /></p>
          <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), add.mutate())}>
            <label htmlFor="whurl" className="sr-only">Endpoint URL</label>
            <input id="whurl" className={`${input} font-mono`} placeholder="https://your-shop.example/holdfast" value={url} onChange={(e) => setUrl(e.target.value)} />
            <Button type="submit" variant="secondary" disabled={!url}><Plus /> Add</Button>
          </form>
          {secret && (
            <p className="rounded-lg border border-soft-line bg-soft-bg p-2 text-sm text-soft-2">
              Signing secret (shown once): <code className="break-all">{secret}</code> <CopyButton value={secret} label="Copy secret" />
            </p>
          )}
          <ul className="space-y-2">
            {wh.data.endpoints.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-2 rounded-lg border border-ink-700 bg-ink-850 p-2 font-mono text-xs">
                <span className="truncate">{e.url}</span>
                <Button variant="ghost" size="sm" onClick={() => del.mutate(e.id)} aria-label={`Delete ${e.url}`}><Trash2 /></Button>
              </li>
            ))}
          </ul>
          {wh.data.endpoints.length > 0 && <Button variant="secondary" size="sm" onClick={() => test.mutate()}><Send /> Send test.ping</Button>}
          {wh.data.deliveries.length > 0 && (
            <table className="w-full text-xs">
              <tbody>
                {wh.data.deliveries.map((d) => (
                  <tr key={d.id} className="border-t border-ink-700">
                    <td className="py-1.5 font-mono">{d.type}</td>
                    <td><Badge tone={d.status === "delivered" ? "final" : d.status === "failed" ? "alarm" : "soft"}>{d.status}</Badge></td>
                    <td className="text-muted">{d.attempts} tries · {d.lastStatus ?? d.lastError ?? ""}</td>
                    <td className="text-muted">{ago(d.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </Card>
  );
}
