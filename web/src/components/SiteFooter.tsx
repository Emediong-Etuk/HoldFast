"use client";
import Link from "next/link";
import { useConfig, useExplorer } from "@/lib/client/config";
import { short } from "@/lib/format";

export function SiteFooter() {
  const c = useConfig();
  const ex = useExplorer();
  return (
    <footer className="border-t border-ink-700/80 py-10 text-sm text-muted">
      <div className="shell grid gap-6 md:grid-cols-3">
        <div>
          <p className="font-display text-fg">Holdfast</p>
          <p className="mt-1 max-w-xs">Paid is escrow at the first block. Settled is after validators verify. We never custody funds and never see your keys.</p>
        </div>
        <div className="space-y-1 font-mono text-xs">
          <p>chain {c?.chainId ?? "—"} · QDay Aevum testnet</p>
          {c && (
            <p>
              escrow <a href={ex.address(c.escrow)}>{short(c.escrow, 8)}</a> (no owner, no admin)
            </p>
          )}
          {c && (
            <p>
              tUSD8 <a href={ex.address(c.token)}>{short(c.token, 8)}</a>
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 md:justify-end">
          <Link href="/proof">Proof</Link>
          <Link href="/docs">Docs</Link>
          <Link href="/docs#threat-model">Threat model</Link>
          {c && <a href={c.repo}>Source</a>}
        </div>
      </div>
      <p className="shell mt-6 text-xs text-faint">Testnet only. No analytics, no cookies except a merchant sign-in session. Rate limits store salted IP hashes, never IPs.</p>
    </footer>
  );
}
