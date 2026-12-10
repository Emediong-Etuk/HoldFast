/** Fixed-window rate limits in SQLite (survive restarts; shared by every request handler in the process). */
import { createHash } from "node:crypto";
import type { DB } from "./db";

export function hit(db: DB, bucket: string, windowSec: number, max: number, now = Date.now()): boolean {
  const ws = Math.floor(now / 1000 / windowSec) * windowSec;
  const row = db.$client
    .prepare(
      "INSERT INTO rate_limits(bucket, window_start, count) VALUES(?, ?, 1) ON CONFLICT(bucket, window_start) DO UPDATE SET count = count + 1 RETURNING count",
    )
    .get(bucket, ws) as { count: number };
  if (Math.random() < 0.01) db.$client.prepare("DELETE FROM rate_limits WHERE window_start < ?").run(ws - 86400 * 2);
  return row.count <= max;
}

/** Salted IP hash: rate-limit keys never store raw IPs. */
export function ipHash(ip: string, salt: string): string {
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 32);
}

/**
 * The caller's IP. Clients can write any X-Forwarded-For they like, so never trust its first entry.
 * Set TRUSTED_IP_HEADER to the header your host sets itself (Render and Cloudflare: cf-connecting-ip;
 * Fly: fly-client-ip). Otherwise take the entry our own proxy appended last.
 */
export function clientIp(headers: Headers, trustedHeader?: string): string {
  if (trustedHeader) {
    const v = headers.get(trustedHeader);
    if (v) return v.split(",")[0].trim();
  }
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return headers.get("x-real-ip") ?? "unknown";
}

/** Daily counters (UTC day) in kv. */
export function dailyAdd(db: DB, name: string, add: bigint, cap: bigint, now = Date.now()): boolean {
  const day = new Date(now).toISOString().slice(0, 10);
  const key = `daily:${name}:${day}`;
  const tx = db.$client.transaction(() => {
    const cur = db.$client.prepare("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | undefined;
    const next = BigInt(cur?.value ?? "0") + add;
    if (next > cap) return false;
    db.$client
      .prepare("INSERT INTO kv(key, value, updated_at) VALUES(?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(key, next.toString(), now);
    return true;
  });
  return tx();
}

export function dailyGet(db: DB, name: string, now = Date.now()): bigint {
  const day = new Date(now).toISOString().slice(0, 10);
  const cur = db.$client.prepare("SELECT value FROM kv WHERE key = ?").get(`daily:${name}:${day}`) as { value: string } | undefined;
  return BigInt(cur?.value ?? "0");
}
