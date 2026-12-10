"use client";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export interface FinalityNow {
  t: number;
  head: number;
  batch: number | null;
  virtualBatch: number | null;
  verifiedBatch: number | null;
  consolidatedBlock: number;
  headTs: number;
  consolidatedTs: number;
  lagBlocks: number;
  lagSeconds: number;
  source: string;
  /** Seconds since the head block's timestamp. */
  headAgeSec: number;
  /** True when the real chain has produced no block for over a minute. */
  halted: boolean;
}

export function useFinalityNow(intervalMs = 5000) {
  return useQuery({ queryKey: ["finality-now"], queryFn: () => api<FinalityNow>("/api/finality/now"), refetchInterval: intervalMs, staleTime: 2000 });
}

export interface Evidence {
  method: string;
  params: unknown[];
  result: unknown;
  at: string;
}
export interface FinalityView {
  stage: string;
  txHash?: string;
  block: string | null;
  blockHash: string | null;
  batch: string | null;
  virtualBatch: string | null;
  verifiedBatch: string | null;
  consolidatedBlock: string | null;
  head: string | null;
  blocksBehind: string | null;
  secondsBehind: number | null;
  degraded: boolean;
  reverted: boolean;
  source: string;
  observedAt: string;
  evidence: Evidence[];
}

export interface OrderView {
  merchant: string;
  orderId: string;
  state: "None" | "Paid" | "Settled" | "Refunded";
  stage: string;
  settledBeforeVerified: boolean;
  payment: { payer: string; amount: string; paidAt: number; paidBlock: number; releaseAfter: number };
  policy: { keeper: string; minHoldSeconds: number; settleStage: number; instantDeliveryMax: string; maxUnsettledPerPayer: string };
  txs: { paid: string | null; settle: string | null; refund: string | null };
  verifiedBatch: string | null;
  settledBy: string | null;
  stageTimes: Record<string, number>;
  relay: { status: string; resubmits: number } | null;
  etaToVerifiedSec: number | null;
  finality: FinalityView | null;
}

export function useOrder(merchant: string, orderId: string, enabled = true) {
  return useQuery({
    queryKey: ["order", merchant, orderId],
    queryFn: () => api<OrderView>(`/api/orders/${merchant}/${orderId}`),
    enabled,
    refetchInterval: (q) => ((q.state.data?.stage === "SETTLED" && q.state.data.txs.settle) || q.state.data?.state === "Refunded" ? false : 4000),
  });
}
