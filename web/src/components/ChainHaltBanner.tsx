"use client";
import { useFinalityNow } from "@/lib/client/hooks";
import { dur, n } from "@/lib/format";

/**
 * Shown only while the chain itself has stopped producing blocks (head older than a minute on the real network).
 * Holdfast cannot fix that; it says so instead of letting a payment look stuck for no reason.
 */
export function ChainHaltBanner() {
  const { data } = useFinalityNow();
  if (!data?.halted) return null;
  return (
    <div className="shell mt-4 rounded-xl border border-alarm-line bg-alarm-bg p-4 text-sm text-alarm" role="status" aria-live="polite">
      <strong>Aevum is not producing blocks right now.</strong> The last block, #{n(data.head)}, is {dur(data.headAgeSec)} old.
      New payments wait until the chain resumes; nothing already paid is lost, and nothing is shown as more final than it is.
    </div>
  );
}
