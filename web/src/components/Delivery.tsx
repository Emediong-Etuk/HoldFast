"use client";
import { Download, KeyRound, Lock, Unlock } from "lucide-react";
import { useState } from "react";
import { deliverMessage } from "@holdfast/quotes";
import type { Signer } from "@/lib/client/signer";
import { Button } from "@/components/ui/button";
import { ErrorNote } from "@/components/bits";
import { dur, tusd8 } from "@/lib/format";
import { ApiError } from "@/lib/client/api";
import { nameOf } from "@/lib/stages";

interface Decision {
  deliver: boolean;
  tier?: "instant" | "settled";
  stage: string;
  etaSec?: number | null;
  amount: string;
  policy?: { instantDeliveryMax: string; maxUnsettledPerPayer: string };
  /** The server's one-sentence reason for holding (over the instant cap, or the payer over its unsettled cap). */
  explain?: string;
  good?: { kind: string; licenseKey?: string; report?: unknown; csv?: string; rows?: number; token?: string };
}

/** Collect the good. The merchant's on-chain policy decides: instant at Paid for small amounts, else at Settled. */
export function Delivery({ merchant, orderId, signer, stage }: { merchant: string; orderId: string; signer: Signer | null; stage: string }) {
  const [d, setD] = useState<Decision | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  async function collect() {
    if (!signer) return;
    setBusy(true);
    setErr(null);
    try {
      const sig = await signer.signMessage(deliverMessage(merchant as `0x${string}`, orderId as `0x${string}`));
      const res = await fetch(`/api/deliver/${merchant}/${orderId}`, { headers: { "x-holdfast-payer": signer.address, "x-holdfast-signature": sig } });
      const body = await res.json();
      if (!res.ok && res.status !== 202) throw new ApiError(res.status, body.error, body.message, body.hint);
      setD(body);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }

  const download = () => {
    if (!d?.good?.csv) return;
    const url = URL.createObjectURL(new Blob([d.good.csv], { type: "text/csv" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "holdfast-finality-samples.csv" });
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-3" id="tour-delivery">
      <Button variant="secondary" onClick={collect} disabled={!signer || busy || stage === "PENDING"} className="w-full">
        <KeyRound /> {busy ? "Asking the merchant…" : d ? "Check again" : "Collect my purchase"}
      </Button>
      {d && !d.deliver && (
        <div className="flex gap-3 rounded-xl border border-soft-line bg-soft-bg p-3 text-sm text-soft-2">
          <Lock className="mt-0.5 size-4 shrink-0" />
          <p>
            Held until <strong>Settled</strong>.{" "}
            {d.explain ?? `This order (${tusd8(d.amount)} tUSD8) is above the merchant's instant limit of ${tusd8(d.policy?.instantDeliveryMax)} tUSD8, set on-chain.`} Current
            stage: {nameOf(d.stage)}. Estimated wait: {dur(d.etaSec)}. Your money is safe in escrow meanwhile; you can close this page and come back to the receipt.
          </p>
        </div>
      )}
      {d?.deliver && (
        <div className="space-y-2 rounded-xl border border-final-line bg-final-bg p-3 text-sm text-final-2">
          <p>
            <Unlock className="mr-1.5 inline size-4 align-[-2px]" />
            Delivered at <strong>{nameOf(d.stage)}</strong> ({d.tier === "instant" ? "instant tier: the merchant accepts the soft-zone risk for small amounts" : "after validators verified the batch"}).
          </p>
          {d.good?.licenseKey && <code className="block rounded bg-ink-950 p-2 text-fg">{d.good.licenseKey}</code>}
          {d.good?.kind === "pulse" && <pre tabIndex={0} aria-label="Report" className="max-h-64 overflow-auto rounded bg-ink-950 p-2 text-[11px] text-fg-2">{JSON.stringify(d.good.report, null, 2)}</pre>}
          {d.good?.csv && (
            <Button variant="secondary" size="sm" onClick={download}>
              <Download /> Download CSV ({d.good.rows} rows)
            </Button>
          )}
        </div>
      )}
      <ErrorNote error={err} />
    </div>
  );
}
