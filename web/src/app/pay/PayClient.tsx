"use client";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { ShieldCheck, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { recoverTypedDataAddress } from "viem";
import { decodeSignedQuote, memoHashOf, quoteToJson, quoteTypedData, type SignedQuote } from "@holdfast/quotes";
import { Card, CardHint, CardTitle } from "@/components/ui/card";
import { AddrLink, ErrorNote } from "@/components/bits";
import { PayFlow } from "@/components/PayFlow";
import { useConfig } from "@/lib/client/config";
import { useWalletSigner } from "@/lib/client/signer";
import { tusd8 } from "@/lib/format";

/** Pay a link. The quote lives in the URL fragment (never sent to a server log); every field is checked here first. */
export function PayClient() {
  const cfg = useConfig();
  const router = useRouter();
  const signer = useWalletSigner();
  const [sq, setSq] = useState<SignedQuote | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [err, setErr] = useState<unknown>(null);

  useEffect(() => {
    const raw = new URLSearchParams(window.location.hash.slice(1)).get("q");
    if (!raw) return setErr(new Error("This link has no quote. Ask the merchant for a new one."));
    try {
      const q = decodeSignedQuote(raw);
      setSq(q);
      const p: string[] = [];
      if (cfg && q.chainId !== cfg.chainId) p.push(`The quote is for chain ${q.chainId}, not Aevum (${cfg.chainId}).`);
      if (cfg && q.escrow.toLowerCase() !== cfg.escrow.toLowerCase()) p.push("The quote names a different escrow contract than this site uses.");
      if (q.memo && memoHashOf(q.memo) !== q.quote.memoHash) p.push("The order description was altered after the merchant signed it.");
      if (q.quote.validUntil < BigInt(Math.floor(Date.now() / 1000))) p.push("This quote has expired. Ask the merchant for a new link.");
      if (cfg)
        recoverTypedDataAddress({ ...quoteTypedData(q.chainId, q.escrow, q.quote), signature: q.merchantSig })
          .then((a) => a.toLowerCase() !== q.quote.merchant.toLowerCase() && setProblems((x) => [...x, "The merchant signature is not valid."]))
          .catch(() => setProblems((x) => [...x, "The merchant signature is not valid."]));
      setProblems(p);
    } catch {
      setErr(new Error("This payment link is damaged. Ask the merchant for a new one."));
    }
  }, [cfg]);

  return (
    <div className="shell mt-10 max-w-2xl space-y-6">
      <div>
        <p className="eyebrow">Payment link</p>
        <h1 className="mt-2 text-3xl font-semibold">{sq ? `${tusd8(sq.quote.amount)} tUSD8` : "…"}</h1>
        {sq?.memo && <p className="mt-1 text-fg-2">{sq.memo.title ?? sq.memo.item}</p>}
      </div>
      <ErrorNote error={err} />
      {problems.length > 0 && (
        <div role="alert" className="flex gap-2 rounded-xl border border-alarm-line bg-alarm-bg p-3 text-sm text-alarm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          <ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}
      {sq && (
        <Card>
          <CardTitle>Check before you pay</CardTitle>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">Merchant</dt><dd><AddrLink address={sq.quote.merchant} /></dd>
            <dt className="text-muted">Paid into</dt><dd><AddrLink address={sq.escrow} label="Holdfast escrow (no owner, no admin)" /></dd>
            <dt className="text-muted">Valid until</dt><dd>{new Date(Number(sq.quote.validUntil) * 1000).toLocaleString()}</dd>
            <dt className="text-muted">Order</dt><dd className="break-all font-mono text-xs">{sq.quote.orderId}</dd>
          </dl>
          <p className="mt-3 flex items-center gap-2 text-sm text-final-2"><ShieldCheck className="size-4" /> The merchant receives the money only after Aevum validators verify the batch.</p>
        </Card>
      )}
      {sq && problems.length === 0 && (
        <Card>
          <CardTitle>Pay with your wallet</CardTitle>
          <div className="mt-3 space-y-3">
            <ConnectButton showBalance={false} />
            {signer ? (
              <PayFlow signedQuote={{ ...sq, quote: quoteToJson(sq.quote) } as never} signer={signer} onPaid={(r) => router.push(`/receipt/${r.merchant}/${r.orderId}`)} />
            ) : (
              <CardHint>Connect a wallet that holds tUSD8 on Aevum. You only sign; no gas needed.</CardHint>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
