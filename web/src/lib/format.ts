export function tusd8(raw: string | bigint | number | null | undefined, digits = 2): string {
  if (raw === null || raw === undefined) return "—";
  const v = BigInt(raw);
  const neg = v < 0n;
  const a = neg ? -v : v;
  const whole = a / 1_000_000n;
  const frac = (a % 1_000_000n).toString().padStart(6, "0");
  const shown = frac.slice(0, Math.max(digits, frac.replace(/0+$/, "").length > digits ? Math.min(6, frac.replace(/0+$/, "").length) : digits));
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}.${shown}`;
}
export const short = (h?: string | null, n = 6) => (h ? `${h.slice(0, n)}…${h.slice(-4)}` : "—");
export function dur(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return "—";
  const s = Math.max(0, Math.round(sec));
  if (s < 90) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 90) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min`;
}
export function ago(ms: number | null | undefined, now = Date.now()): string {
  if (!ms) return "—";
  return `${dur((now - ms) / 1000)} ago`;
}
export const n = (x: string | number | bigint | null | undefined) => (x === null || x === undefined ? "—" : Number(x).toLocaleString("en-US"));
