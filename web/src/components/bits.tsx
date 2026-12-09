"use client";
import { Check, Copy, ExternalLink } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useExplorer } from "@/lib/client/config";
import { short } from "@/lib/format";
import { cn } from "@/lib/cn";

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      type="button"
      onClick={() => navigator.clipboard.writeText(value).then(() => (setOk(true), setTimeout(() => setOk(false), 1200)))}
      className="inline-flex items-center rounded p-1 text-muted hover:bg-ink-700 hover:text-fg"
      aria-label={ok ? "Copied" : label}
      title={label}
    >
      {ok ? <Check className="size-3.5 text-final" /> : <Copy className="size-3.5" />}
    </button>
  );
}

export function TxLink({ hash, label }: { hash?: string | null; label?: string }) {
  const ex = useExplorer();
  if (!hash) return <span className="text-faint">—</span>;
  return (
    <span className="inline-flex items-center gap-1 font-mono text-xs">
      <a href={ex.tx(hash)} target="_blank" rel="noreferrer">
        {label ?? short(hash, 8)} <ExternalLink className="inline size-3" />
      </a>
      <CopyButton value={hash} label="Copy transaction hash" />
    </span>
  );
}

export function AddrLink({ address, label }: { address?: string | null; label?: string }) {
  const ex = useExplorer();
  if (!address) return <span className="text-faint">—</span>;
  return (
    <span className="inline-flex items-center gap-1 font-mono text-xs">
      <a href={ex.address(address)} target="_blank" rel="noreferrer">
        {label ?? short(address, 6)}
      </a>
      <CopyButton value={address} label="Copy address" />
    </span>
  );
}

export function Stat({ label, value, hint, tone, className }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "soft" | "final"; className?: string }) {
  return (
    <div className={cn("rounded-xl border border-ink-700 bg-ink-900 p-4", className)}>
      <p className="eyebrow">{label}</p>
      <p className={cn("num mt-1 font-display text-2xl font-semibold", tone === "soft" && "text-soft-2", tone === "final" && "text-final-2")}>{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const e = error as { message?: string; hint?: string };
  return (
    <div role="alert" className="rounded-xl border border-alarm-line bg-alarm-bg p-3 text-sm text-alarm">
      {e.message ?? String(error)}
      {e.hint && <span className="block text-alarm/80">{e.hint}</span>}
    </div>
  );
}
