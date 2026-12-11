/** One vocabulary for the finality ladder, used by every page. Amber = soft, teal = final, rose = trouble. */
export const LADDER = ["PENDING", "PAID", "BATCHED", "VIRTUALIZED", "VERIFIED", "SETTLED"] as const;
export type LadderStage = (typeof LADDER)[number] | "REORGED" | "DROPPED";
export type Tone = "neutral" | "soft" | "final" | "alarm";

export const STAGE_META: Record<LadderStage, { label: string; short: string; tone: Tone; what: string }> = {
  PENDING: { label: "Submitted", short: "Sent", tone: "neutral", what: "The transaction is in the mempool. Nothing has moved yet." },
  PAID: { label: "Paid · in escrow", short: "Paid", tone: "soft", what: "In an Aevum block. The money is locked in the escrow, not with the merchant. This block can still be rolled back." },
  BATCHED: { label: "Batched", short: "Batched", tone: "soft", what: "The sequencer put the block into a batch. Still soft." },
  VIRTUALIZED: { label: "Posted to L1", short: "Posted", tone: "soft", what: "The batch data is posted to L1 (sendSequences). The order is fixed, but not yet proven." },
  VERIFIED: { label: "Verified", short: "Verified", tone: "final", what: "M-of-N validators verified the batch (verifyBatches). It can no longer be rolled back." },
  SETTLED: { label: "Settled · merchant paid", short: "Settled", tone: "final", what: "The escrow released the money to the merchant, after the batch was verified." },
  REORGED: { label: "Rolled back", short: "Rolled back", tone: "alarm", what: "The block was replaced. The watchtower re-submits the same signed payment while it is still valid." },
  DROPPED: { label: "Dropped", short: "Dropped", tone: "alarm", what: "The transaction left the mempool. The watchtower re-submits it while the signature is valid." },
};

export function rank(s: string): number {
  const i = (LADDER as readonly string[]).indexOf(s);
  return i < 0 ? -1 : i;
}
export const toneOf = (s: string): Tone => STAGE_META[s as LadderStage]?.tone ?? "neutral";
/** The display name for a stage ("Posted to L1", not "VIRTUALIZED"); unknown values pass through. */
export const nameOf = (s: string): string => (s === "VIRTUALIZED" ? "Posted to L1" : (STAGE_META[s as LadderStage]?.short ?? s));
