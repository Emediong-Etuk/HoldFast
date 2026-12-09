"use client";
import { motion } from "motion/react";
import { Fingerprint, Loader2, Send } from "lucide-react";
import { useState } from "react";
import { receiveAuthTypedData, authorizationFor, SignedQuoteSchema } from "@holdfast/quotes";
import { Button } from "@/components/ui/button";
import { ErrorNote } from "@/components/bits";
import { post } from "@/lib/client/api";
import type { Signer } from "@/lib/client/signer";
import { useConfig } from "@/lib/client/config";
import { dur, tusd8 } from "@/lib/format";

export interface SignedQuoteJson {
  quote: { merchant: string; orderId: string; amount: string; payer: string; validUntil: string; memoHash: string };
  merchantSig: string;
  memo?: Record<string, string>;
  chainId: number;
  escrow: string;
}
export interface AuthWindow {
  minSeconds: number;
  maxSeconds: number;
  recommendedSeconds: number;
}
export interface PaidResult {
  txHash: string;
  merchant: string;
  orderId: string;
}

/**
 * Gasless pay: the payer signs an EIP-3009 ReceiveWithAuthorization (exact amount → escrow, per-order nonce)
 * in the browser; the relayer submits it and pays the gas. No approval, no tQDAY needed.
 */
export function PayFlow({ signedQuote, authWindow, signer, onPaid, disabled }: { signedQuote: SignedQuoteJson; authWindow?: AuthWindow; signer: Signer | null; onPaid: (r: PaidResult) => void; disabled?: boolean }) {
  const cfg = useConfig();
  const [step, setStep] = useState<"idle" | "sign" | "relay">("idle");
  const [err, setErr] = useState<unknown>(null);
  const windowSec = authWindow?.recommendedSeconds ?? 6 * 3600;

  async function pay() {
    if (!signer || !cfg) return;
    setErr(null);
    try {
      setStep("sign");
      const sq = SignedQuoteSchema.parse(signedQuote);
      const validBefore = BigInt(Math.floor(Date.now() / 1000) + windowSec);
      const auth = authorizationFor(sq.escrow, sq.quote, signer.address, validBefore);
      const signature = await signer.signTypedData(receiveAuthTypedData(cfg.chainId, cfg.token, auth));
      setStep("relay");
      const r = await post<PaidResult & { stage: string }>("/api/relay/pay", {
        signedQuote,
        authorization: { from: signer.address, validAfter: "0", validBefore: validBefore.toString(), signature },
      });
      onPaid(r);
    } catch (e) {
      setErr(e);
    } finally {
      setStep("idle");
    }
  }

  return (
    <div className="space-y-3" id="tour-pay">
      <Button size="lg" className="w-full" onClick={pay} disabled={disabled || !signer || step !== "idle"}>
        {step === "sign" ? <Loader2 className="animate-spin" /> : step === "relay" ? <Send /> : <Fingerprint />}
        {step === "sign" ? "Signing in your browser…" : step === "relay" ? "Relaying (we pay the gas)…" : `Sign & pay ${tusd8(signedQuote.quote.amount)} tUSD8`}
      </Button>
      <p className="text-xs text-muted">
        You sign one EIP-3009 authorization: exactly {tusd8(signedQuote.quote.amount)} tUSD8, only to the escrow, only for this order, valid {dur(windowSec)} so a rolled-back
        payment can be re-submitted. Gas is on us.
      </p>
      {err ? (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          <ErrorNote error={err} />
        </motion.div>
      ) : null}
    </div>
  );
}
