/** Holdfast architecture as plain SVG (no runtime Mermaid, no innerHTML, CSP-safe). Source of truth: README's Mermaid. */
const W = 960;
const H = 430;

type Box = { id: string; x: number; y: number; w: number; h: number; title: string; lines: string[]; tone?: "soft" | "final" | "plain" };
const boxes: Box[] = [
  { id: "buyer", x: 20, y: 30, w: 200, h: 86, title: "Buyer (browser)", lines: ["burner key in sessionStorage", "or any wallet"] },
  { id: "agent", x: 20, y: 150, w: 200, h: 86, title: "Agent", lines: ["@holdfast/agent", "checks every 402 first"] },
  { id: "merchant", x: 20, y: 270, w: 200, h: 86, title: "Merchant", lines: ["signs quotes + policy", "receives webhooks"] },
  { id: "web", x: 300, y: 60, w: 250, h: 150, title: "Web app (Next.js)", lines: ["quotes · relayer (gasless)", "HTTP 402 agent rail", "delivery · receipts · SIWE", "monitor · proof"] },
  { id: "keeper", x: 300, y: 250, w: 250, h: 120, title: "Keeper", lines: ["indexer (verified-only)", "settler · watchtower", "signed webhooks"] },
  { id: "db", x: 330, y: 388, w: 190, h: 34, title: "SQLite /data", lines: [] },
  { id: "escrow", x: 640, y: 40, w: 300, h: 120, title: "HoldfastEscrow", lines: ["no owner, admin, pause, upgrade", "Paid → Settled (keeper or anyone after 24 h)", "tUSD8 via receiveWithAuthorization"], tone: "final" },
  { id: "rpc", x: 640, y: 210, w: 300, h: 150, title: "Aevum RPC (chain 44005)", lines: ["eth_* (1 s blocks)", "zkevm_batchNumberByBlockNumber", "zkevm_virtualBatchNumber", "zkevm_verifiedBatchNumber", "zkevm_isBlockConsolidated"], tone: "soft" },
];
const byId = Object.fromEntries(boxes.map((b) => [b.id, b]));
type Edge = { from: string; to: string; label: string; fx?: number; fy?: number; tx?: number; ty?: number };
const edges: Edge[] = [
  { from: "buyer", to: "web", label: "sign 3009", fy: 0.5, ty: 0.25 },
  { from: "agent", to: "web", label: "402 / X-PAYMENT", fy: 0.5, ty: 0.65 },
  { from: "merchant", to: "web", label: "policy sig", fy: 0.3, ty: 0.95 },
  { from: "keeper", to: "merchant", label: "webhooks", fy: 0.7, ty: 0.75 },
  { from: "web", to: "escrow", label: "payWithAuthorization", fy: 0.3, ty: 0.5 },
  { from: "keeper", to: "escrow", label: "settleMany(verifiedBatch)", fy: 0.2, ty: 0.9 },
  { from: "keeper", to: "rpc", label: "finality", fy: 0.6, ty: 0.75 },
  { from: "web", to: "rpc", label: "reads", fy: 0.8, ty: 0.2 },
];

function anchor(b: Box, side: "l" | "r", f = 0.5) {
  return { x: side === "l" ? b.x : b.x + b.w, y: b.y + b.h * f };
}

export function ArchitectureDiagram() {
  return (
    <figure className="overflow-x-auto rounded-xl border border-ink-700 bg-ink-950 p-3" tabIndex={0} aria-labelledby="arch-cap">
      <svg viewBox={`0 0 ${W} ${H}`} className="min-w-[760px]" role="img" aria-labelledby="arch-title arch-desc">
        <title id="arch-title">Holdfast architecture</title>
        <desc id="arch-desc">
          Buyers, agents and merchants talk to the web app, which relays gasless payments into the HoldfastEscrow contract on Aevum. The keeper reads finality from Aevum&apos;s zkevm
          RPC methods, settles verified payments, re-submits rolled-back ones and sends signed webhooks. Web app and keeper share one SQLite file.
        </desc>
        <defs>
          <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="var(--color-muted)" />
          </marker>
        </defs>
        {edges.map((e) => {
          const a = byId[e.from];
          const b = byId[e.to];
          const leftToRight = a.x < b.x;
          const p = anchor(a, leftToRight ? "r" : "l", e.fy);
          const q = anchor(b, leftToRight ? "l" : "r", e.ty);
          const mx = (p.x + q.x) / 2;
          return (
            <g key={`${e.from}-${e.to}`}>
              <path d={`M${p.x},${p.y} C${mx},${p.y} ${mx},${q.y} ${q.x},${q.y}`} fill="none" stroke="var(--color-ink-600)" strokeWidth="1.5" markerEnd="url(#arr)" />
              <text x={mx} y={(p.y + q.y) / 2 - 6} textAnchor="middle" className="fill-[var(--color-muted)] font-mono" fontSize="11">
                {e.label}
              </text>
            </g>
          );
        })}
        <path d={`M425,370 L425,388`} stroke="var(--color-ink-600)" strokeWidth="1.5" />
        <path d={`M560,210 C590,300 560,395 520,405`} fill="none" stroke="var(--color-ink-600)" strokeWidth="1.5" strokeDasharray="4 4" />
        {boxes.map((b) => {
          const stroke = b.tone === "final" ? "var(--color-final)" : b.tone === "soft" ? "var(--color-soft)" : "var(--color-ink-600)";
          return (
            <g key={b.id}>
              <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="10" fill="var(--color-ink-900)" stroke={stroke} strokeWidth="1.5" />
              <text x={b.x + 14} y={b.y + (b.lines.length ? 24 : 22)} className="fill-[var(--color-fg)]" fontSize="14" fontWeight="600">
                {b.title}
              </text>
              {b.lines.map((l, i) => (
                <text key={l} x={b.x + 14} y={b.y + 46 + i * 19} className="fill-[var(--color-fg-2)] font-mono" fontSize="11.5">
                  {l}
                </text>
              ))}
            </g>
          );
        })}
      </svg>
      <figcaption id="arch-cap" className="mt-2 text-xs text-muted">
        Teal = final (the escrow releases only after verification). Amber = soft (finality is read from Aevum&apos;s RPC and audited by <code className="font-mono">pnpm verify</code>).
      </figcaption>
    </figure>
  );
}
