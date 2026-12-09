/**
 * Merchant webhooks: HMAC-SHA256 over `timestamp.rawBody`, header `Holdfast-Signature: t=<unix>,v1=<hex>`,
 * unique `Holdfast-Event-Id`, retries with exponential backoff for up to 24 h, delivery log.
 *
 * SSRF guard: HTTPS only, DNS resolved and checked at CONNECT time (no rebinding), private / loopback /
 * link-local / CGNAT / multicast ranges refused, no redirects, 5 s timeout, response capped at 16 KiB.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { lookup as dnsLookup } from "node:dns";
import { isIP, type LookupFunction } from "node:net";
import { Agent, fetch as undiciFetch } from "undici";
import type { DB } from "./db";
import { log } from "./log";

export const WEBHOOK_EVENTS = [
  "payment.paid",
  "payment.virtualized",
  "payment.verified",
  "payment.settled",
  "payment.reorged",
  "payment.resubmitted",
  "payment.refunded",
  "payment.cancelled",
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export const MAX_RETRY_MS = 24 * 3600 * 1000;
export const TOLERANCE_SEC = 300;

export function sign(secret: string, timestamp: number, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

export function signatureHeader(secret: string, timestamp: number, rawBody: string): string {
  return `t=${timestamp},v1=${sign(secret, timestamp, rawBody)}`;
}

/**
 * Verify a Holdfast webhook (this is the snippet published on /docs).
 * Rejects bad signatures, timestamps outside ±5 min, and (with `seen`) replayed event ids.
 */
export function verifyWebhook(
  secret: string,
  header: string | null,
  rawBody: string,
  o: { nowSec?: number; eventId?: string | null; seen?: Set<string> } = {},
): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(",").map((kv) => kv.split("=", 2) as [string, string]));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || !parts.v1 || !/^[0-9a-f]{64}$/.test(parts.v1)) return false;
  const now = o.nowSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - t) > TOLERANCE_SEC) return false;
  const expected = Buffer.from(sign(secret, t, rawBody), "hex");
  const got = Buffer.from(parts.v1, "hex");
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return false;
  if (o.seen && o.eventId) {
    if (o.seen.has(o.eventId)) return false;
    o.seen.add(o.eventId);
  }
  return true;
}

// ---------------------------------------------------------------- SSRF guard

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((a, b) => (a << 8) + Number(b), 0) >>> 0;
}
const V4_BLOCKED: Array<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

export function isBlockedIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const n = ipv4ToInt(ip);
    return V4_BLOCKED.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (ipv4ToInt(base) & mask);
    });
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === "::" || s === "::1") return true;
    const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isBlockedIp(mapped[1]);
    if (/^::ffff:/.test(s)) return true;
    if (/^f[cd]/.test(s)) return true; // fc00::/7 unique local
    if (/^fe[89ab]/.test(s)) return true; // fe80::/10 link-local
    if (/^ff/.test(s)) return true; // multicast
    if (/^64:ff9b:/.test(s)) return true; // NAT64 can reach v4 private
    if (/^2001:db8:/.test(s)) return true;
    return false;
  }
  return true;
}

export class SsrfError extends Error {}

/** Static checks on a webhook URL (before any network). */
export function checkWebhookUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new SsrfError("Not a valid URL");
  }
  if (u.protocol !== "https:") throw new SsrfError("Webhook URLs must use https://");
  if (u.username || u.password) throw new SsrfError("Credentials in webhook URLs are not allowed");
  if (raw.length > 500) throw new SsrfError("URL too long");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) {
    throw new SsrfError("Internal hostnames are not allowed");
  }
  if (isIP(host) && isBlockedIp(host)) throw new SsrfError("Private or reserved IP addresses are not allowed");
  if (u.port && !["443", "8443"].includes(u.port)) throw new SsrfError("Only ports 443 and 8443 are allowed");
  return u;
}

/** DNS lookup that refuses blocked addresses — used at connect time, so DNS rebinding cannot bypass it. */
export const guardedLookup: LookupFunction = (hostname, options, cb) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return cb(err, "", 4);
    const list = addresses as unknown as Array<{ address: string; family: number }>;
    const bad = list.find((a) => isBlockedIp(a.address));
    if (bad || list.length === 0) return cb(new SsrfError(`Refusing to connect to ${hostname}: resolves to a private or reserved address`), "", 4);
    if ((options as { all?: boolean }).all) return (cb as unknown as (e: null, a: typeof list) => void)(null, list);
    cb(null, list[0].address, list[0].family);
  });
};

const agent = new Agent({ connect: { lookup: guardedLookup, timeout: 5000 }, headersTimeout: 5000, bodyTimeout: 5000 });

export type PostFn = (url: string, body: string, headers: Record<string, string>) => Promise<{ status: number }>;

export const guardedPost: PostFn = async (url, body, headers) => {
  checkWebhookUrl(url);
  const res = await undiciFetch(url, {
    method: "POST",
    body,
    headers: { "content-type": "application/json", "user-agent": "Holdfast-Webhooks/1", ...headers },
    redirect: "manual",
    dispatcher: agent,
    signal: AbortSignal.timeout(5000),
  });
  // Read at most 16 KiB, then drop the rest.
  const reader = res.body?.getReader();
  let read = 0;
  if (reader) {
    while (read < 16 * 1024) {
      const { done, value } = await reader.read();
      if (done) break;
      read += value.byteLength;
    }
    await reader.cancel().catch(() => {});
  }
  return { status: res.status };
};

// ---------------------------------------------------------------- endpoints + queue

export function newSecret(): string {
  return "whsec_" + randomBytes(24).toString("hex");
}

export interface EndpointRow {
  id: string;
  merchant: string;
  url: string;
  secret: string;
  events: string;
  disabled: number;
  createdAt: number;
}

export function listEndpoints(db: DB, merchant: string): EndpointRow[] {
  return db.$client
    .prepare("SELECT id, merchant, url, secret, events, disabled, created_at AS createdAt FROM webhook_endpoints WHERE merchant = ? ORDER BY created_at")
    .all(merchant.toLowerCase()) as EndpointRow[];
}

export function addEndpoint(db: DB, merchant: string, url: string, events: string[] | "*" = "*"): EndpointRow {
  checkWebhookUrl(url);
  const count = (db.$client.prepare("SELECT COUNT(*) c FROM webhook_endpoints WHERE merchant = ?").get(merchant.toLowerCase()) as { c: number }).c;
  if (count >= 5) throw new SsrfError("At most 5 webhook endpoints per merchant");
  const row: EndpointRow = {
    id: "we_" + randomBytes(8).toString("hex"),
    merchant: merchant.toLowerCase(),
    url,
    secret: newSecret(),
    events: events === "*" ? "*" : events.join(","),
    disabled: 0,
    createdAt: Date.now(),
  };
  db.$client
    .prepare("INSERT INTO webhook_endpoints(id, merchant, url, secret, events, disabled, created_at) VALUES(?, ?, ?, ?, ?, 0, ?)")
    .run(row.id, row.merchant, row.url, row.secret, row.events, row.createdAt);
  return row;
}

export function removeEndpoint(db: DB, merchant: string, id: string): boolean {
  return db.$client.prepare("DELETE FROM webhook_endpoints WHERE id = ? AND merchant = ?").run(id, merchant.toLowerCase()).changes > 0;
}

/** Queue an event for every endpoint of `merchant` that subscribes to it. Idempotent per (endpoint, eventId). */
export function enqueue(db: DB, merchant: string, type: WebhookEvent | "test.ping", eventId: string, data: Record<string, unknown>, now = Date.now()): number {
  const eps = listEndpoints(db, merchant).filter((e) => !e.disabled && (e.events === "*" || e.events.split(",").includes(type) || type === "test.ping"));
  const payload = JSON.stringify(
    { id: eventId, type, created: Math.floor(now / 1000), data },
    (_k, v) => (typeof v === "bigint" ? v.toString() : v),
  );
  let n = 0;
  for (const e of eps) {
    n += db.$client
      .prepare("INSERT OR IGNORE INTO webhook_deliveries(endpoint_id, event_id, type, payload, attempts, next_attempt_at, status, created_at) VALUES(?, ?, ?, ?, 0, ?, 'pending', ?)")
      .run(e.id, eventId, type, payload, now, now).changes;
  }
  return n;
}

export function backoffMs(attempts: number): number {
  return Math.min(3600_000, 10_000 * 2 ** Math.max(0, attempts - 1));
}

/** Deliver due webhooks. Returns counts. */
export async function deliverDue(db: DB, post: PostFn = guardedPost, now = Date.now(), limit = 50) {
  const due = db.$client
    .prepare(
      `SELECT d.id, d.endpoint_id AS endpointId, d.event_id AS eventId, d.payload, d.attempts, d.created_at AS createdAt, e.url, e.secret
       FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id
       WHERE d.status = 'pending' AND d.next_attempt_at <= ? ORDER BY d.next_attempt_at LIMIT ?`,
    )
    .all(now, limit) as Array<{ id: number; endpointId: string; eventId: string; payload: string; attempts: number; createdAt: number; url: string; secret: string }>;
  let delivered = 0;
  let failed = 0;
  for (const d of due) {
    const t = Math.floor(now / 1000);
    let status = 0;
    let err: string | null = null;
    try {
      ({ status } = await post(d.url, d.payload, {
        "Holdfast-Signature": signatureHeader(d.secret, t, d.payload),
        "Holdfast-Event-Id": d.eventId,
      }));
    } catch (e) {
      err = (e as Error).message.slice(0, 200);
    }
    const attempts = d.attempts + 1;
    if (status >= 200 && status < 300) {
      delivered++;
      db.$client.prepare("UPDATE webhook_deliveries SET status='delivered', attempts=?, last_status=?, delivered_at=?, last_error=NULL WHERE id=?").run(attempts, status, now, d.id);
    } else {
      const next = now + backoffMs(attempts);
      const giveUp = next - d.createdAt > MAX_RETRY_MS;
      if (giveUp) failed++;
      db.$client
        .prepare("UPDATE webhook_deliveries SET status=?, attempts=?, last_status=?, last_error=?, next_attempt_at=? WHERE id=?")
        .run(giveUp ? "failed" : "pending", attempts, status || null, err ?? `HTTP ${status}`, next, d.id);
      log.warn({ endpoint: d.endpointId, eventId: d.eventId, status, err }, "webhook delivery failed");
    }
  }
  return { attempted: due.length, delivered, failed };
}

export function deliveryLog(db: DB, merchant: string, limit = 50) {
  return db.$client
    .prepare(
      `SELECT d.id, d.endpoint_id AS endpointId, d.event_id AS eventId, d.type, d.attempts, d.status, d.last_status AS lastStatus, d.last_error AS lastError,
              d.created_at AS createdAt, d.delivered_at AS deliveredAt, d.next_attempt_at AS nextAttemptAt
       FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id WHERE e.merchant = ? ORDER BY d.id DESC LIMIT ?`,
    )
    .all(merchant.toLowerCase(), limit);
}
