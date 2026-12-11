"use client";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardHint, CardTitle } from "@/components/ui/card";
import { AddrLink, CopyButton, ErrorNote, Stat, TxLink } from "@/components/bits";
import { Delivery } from "@/components/Delivery";
import { EvidenceList, Ladder } from "@/components/Ladder";
import { loadBurner } from "@/lib/client/burner";
import { burnerSigner, useWalletSigner, type Signer } from "@/lib/client/signer";
import { useOrder } from "@/lib/client/hooks";
import { dur, short, tusd8 } from "@/lib/format";
import { nameOf, STAGE_META, type LadderStage } from "@/lib/stages";

/** The relayer's record of the signed authorization. "submitted" means the watchtower holds it until Verified. */
const RELAY_LABEL: Record<string, string> = {
  inflight: "being sent",
  submitted: "sent · watchtower holds the signed payment until Verified",
  resubmitted: "re-sent after a rollback · watched until Verified",
  final: "final (verified) · watch ended",
  paid: "paid by another transaction",
  expired: "authorization expired unpaid",
  cancelled: "cancelled by the payer before relay",
  failed: "relay failed",
};

export function ReceiptClient({ merchant, orderId }: { merchant: string; orderId: string }) {
  const { data: o, error, isLoading } = useOrder(merchant, orderId);
  const wallet = useWalletSigner();
  const [burner, setBurner] = useState<Signer | null>(null);
  useEffect(() => {
    const b = loadBurner();
    if (b) setBurner(burnerSigner(b));
  }, []);
  const payer = o?.payment.payer.toLowerCase();
  const signer = [burner, wallet].find((s) => s && s.address.toLowerCase() === payer) ?? null;
  const meta = o ? STAGE_META[o.stage as LadderStage] : null;
  const [url, setUrl] = useState("");
  useEffect(() => setUrl(window.location.href), []);

  return (
    <div className="shell mt-10 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Receipt · order {short(orderId, 10)}</p>
          <h1 className="mt-2 text-3xl font-semibold">{o ? `${tusd8(o.payment.amount)} tUSD8` : "Loading…"}</h1>
          {meta && <p className="mt-1 max-w-xl text-fg-2">{meta.what}</p>}
        </div>
        {o && (
          <div className="flex items-center gap-2">
            <Badge tone={meta?.tone ?? "neutral"}>{nameOf(o.stage)}</Badge>
            <span className="inline-flex items-center gap-1 font-mono text-xs text-muted">
              share <CopyButton value={url} label="Copy receipt link" />
            </span>
          </div>
        )}
      </div>
      <ErrorNote error={error} />
      {o?.settledBeforeVerified && (
        <div role="alert" className="rounded-xl border border-alarm-line bg-alarm-bg p-3 text-sm text-alarm">
          The escrow shows Settled but our source does not yet show the batch as verified. We keep showing the verified stage only — this should not happen; see /proof.
        </div>
      )}
      {o?.state === "None" && !o.txs.paid && <CardHint>No payment for this order yet. If you just paid, it appears within a few seconds.</CardHint>}

      {o && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Escrow state" value={o.state} tone={o.state === "Settled" ? "final" : o.state === "Paid" ? "soft" : undefined} hint={o.state === "Paid" ? "locked in escrow; not yet with the merchant" : undefined} />
          <Stat label="Time to verified" value={o.etaToVerifiedSec ? `~${dur(o.etaToVerifiedSec)}` : o.stage === "SETTLED" || o.stage === "VERIFIED" ? "done" : "—"} hint="estimate: p50 of this server's recent lag samples, so it grows while the verifier is stalled" />
          <Stat label="Merchant settles at" value={o.policy.settleStage === 3 ? "Verified" : "Posted to L1"} hint={`hold ≥ ${dur(o.policy.minHoldSeconds)}; anyone may settle after 24 h`} />
          <Stat label="Instant delivery up to" value={`${tusd8(o.policy.instantDeliveryMax)}`} hint={`per payer cap ${tusd8(o.policy.maxUnsettledPerPayer)} tUSD8`} />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <Card>
          <CardTitle>Finality ladder</CardTitle>
          <div className="mt-4">{isLoading ? <CardHint>Reading Aevum…</CardHint> : o && <Ladder stage={o.stage} stageTimes={o.stageTimes} finality={o.finality} paidTx={o.txs.paid} settleTx={o.txs.settle} etaSec={o.etaToVerifiedSec} resubmits={o.relay?.resubmits} />}</div>
        </Card>
        <div className="space-y-6">
          <Card>
            <CardTitle>Parties and transactions</CardTitle>
            {o && (
              <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted">Merchant</dt>
                <dd><AddrLink address={o.merchant} /></dd>
                <dt className="text-muted">Payer</dt>
                <dd><AddrLink address={o.payment.payer} /></dd>
                <dt className="text-muted">Keeper</dt>
                <dd><AddrLink address={o.policy.keeper} /></dd>
                <dt className="text-muted">Payment</dt>
                <dd><TxLink hash={o.txs.paid} /></dd>
                <dt className="text-muted">Settlement</dt>
                <dd><TxLink hash={o.txs.settle} /></dd>
                {o.txs.refund && (
                  <>
                    <dt className="text-muted">Refund</dt>
                    <dd><TxLink hash={o.txs.refund} /></dd>
                  </>
                )}
                {o.relay && (
                  <>
                    <dt className="text-muted">Relay</dt>
                    <dd className="text-xs">{RELAY_LABEL[o.relay.status] ?? o.relay.status}{o.relay.resubmits ? ` · re-submitted ${o.relay.resubmits}×` : ""}</dd>
                  </>
                )}
              </dl>
            )}
          </Card>
          {o && o.state !== "None" && (
            <Card>
              <CardTitle>Your purchase</CardTitle>
              <div className="mt-4">
                {signer ? <Delivery merchant={merchant} orderId={orderId} signer={signer} stage={o.stage} /> : <CardHint>Only the paying wallet can collect. Open this receipt in the tab you paid from, or connect that wallet.</CardHint>}
              </div>
            </Card>
          )}
          <EvidenceList finality={o?.finality} />
        </div>
      </div>
    </div>
  );
}
