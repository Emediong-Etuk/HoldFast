/**
 * SQLite (one file at DATA_DIR/holdfast.db) via Drizzle. Stores only what the chain cannot hold:
 * signed authorizations for the watchtower, webhook endpoints/secrets and delivery log, finality samples,
 * rate-limit counters, keeper heartbeat/log, and a rebuildable index cache of escrow events.
 * If the file is lost, everything except stored authorizations rebuilds from chain.
 */
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { integer, primaryKey, sqliteTable, text, index } from "drizzle-orm/sqlite-core";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

export const authorizations = sqliteTable(
  "authorizations",
  {
    merchant: text("merchant").notNull(),
    orderId: text("order_id").notNull(),
    payer: text("payer").notNull(),
    amount: text("amount").notNull(),
    validAfter: text("valid_after").notNull(),
    validBefore: integer("valid_before").notNull(),
    signature: text("signature").notNull(),
    quoteJson: text("quote_json").notNull(),
    merchantSig: text("merchant_sig").notNull(),
    txHash: text("tx_hash"),
    status: text("status").notNull(), // inflight | submitted | paid | reorged | resubmitted | expired | cancelled | failed
    submittedAt: integer("submitted_at"),
    resubmits: integer("resubmits").notNull().default(0),
    lastError: text("last_error"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.merchant, t.orderId] }), index("auth_status").on(t.status)],
);

export const payments = sqliteTable(
  "payments",
  {
    merchant: text("merchant").notNull(),
    orderId: text("order_id").notNull(),
    payer: text("payer").notNull(),
    amount: text("amount").notNull(),
    memoHash: text("memo_hash"),
    releaseAfter: integer("release_after"),
    paidTx: text("paid_tx").notNull(),
    paidBlock: integer("paid_block").notNull(),
    paidBlockHash: text("paid_block_hash").notNull(),
    paidAt: integer("paid_at"),
    state: text("state").notNull(), // Paid | Settled | Refunded | Reorged
    stage: text("stage").notNull(),
    stageTimes: text("stage_times").notNull().default("{}"),
    settleTx: text("settle_tx"),
    settleBlock: integer("settle_block"),
    verifiedBatch: text("verified_batch"),
    settledBy: text("settled_by"),
    refundTx: text("refund_tx"),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.merchant, t.orderId] }), index("pay_state").on(t.state), index("pay_payer").on(t.payer)],
);

export const samples = sqliteTable("finality_samples", {
  t: integer("t").primaryKey(),
  head: integer("head").notNull(),
  batch: integer("batch"),
  virtualBatch: integer("virtual_batch"),
  verifiedBatch: integer("verified_batch"),
  consolidatedBlock: integer("consolidated_block").notNull(),
  headTs: integer("head_ts").notNull(),
  consolidatedTs: integer("consolidated_ts").notNull(),
});

export const webhookEndpoints = sqliteTable("webhook_endpoints", {
  id: text("id").primaryKey(),
  merchant: text("merchant").notNull(),
  url: text("url").notNull(),
  secret: text("secret").notNull(),
  events: text("events").notNull().default("*"),
  disabled: integer("disabled").notNull().default(0),
  createdAt: integer("created_at").notNull(),
});

export const webhookDeliveries = sqliteTable(
  "webhook_deliveries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    endpointId: text("endpoint_id").notNull(),
    eventId: text("event_id").notNull(),
    type: text("type").notNull(),
    payload: text("payload").notNull(),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: integer("next_attempt_at").notNull(),
    status: text("status").notNull(), // pending | delivered | failed
    lastStatus: integer("last_status"),
    lastError: text("last_error"),
    createdAt: integer("created_at").notNull(),
    deliveredAt: integer("delivered_at"),
  },
  (t) => [index("wd_status").on(t.status, t.nextAttemptAt)],
);

export const rateLimits = sqliteTable(
  "rate_limits",
  {
    bucket: text("bucket").notNull(),
    windowStart: integer("window_start").notNull(),
    count: integer("count").notNull(),
  },
  (t) => [primaryKey({ columns: [t.bucket, t.windowStart] })],
);

export const kv = sqliteTable("kv", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const keeperLog = sqliteTable("keeper_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  t: integer("t").notNull(),
  action: text("action").notNull(),
  data: text("data").notNull(),
});

export const siweNonces = sqliteTable("siwe_nonces", {
  nonce: text("nonce").primaryKey(),
  createdAt: integer("created_at").notNull(),
  used: integer("used").notNull().default(0),
});

export const drips = sqliteTable("drips", {
  address: text("address").primaryKey(),
  ipHash: text("ip_hash").notNull(),
  amount: text("amount").notNull(),
  txHash: text("tx_hash").notNull(),
  createdAt: integer("created_at").notNull(),
});


const DDL = `
CREATE TABLE IF NOT EXISTS authorizations (merchant TEXT NOT NULL, order_id TEXT NOT NULL, payer TEXT NOT NULL, amount TEXT NOT NULL,
  valid_after TEXT NOT NULL, valid_before INTEGER NOT NULL, signature TEXT NOT NULL, quote_json TEXT NOT NULL, merchant_sig TEXT NOT NULL,
  tx_hash TEXT, status TEXT NOT NULL, submitted_at INTEGER, resubmits INTEGER NOT NULL DEFAULT 0, last_error TEXT, created_at INTEGER NOT NULL,
  PRIMARY KEY (merchant, order_id));
CREATE INDEX IF NOT EXISTS auth_status ON authorizations(status);
CREATE TABLE IF NOT EXISTS payments (merchant TEXT NOT NULL, order_id TEXT NOT NULL, payer TEXT NOT NULL, amount TEXT NOT NULL, memo_hash TEXT,
  release_after INTEGER, paid_tx TEXT NOT NULL, paid_block INTEGER NOT NULL, paid_block_hash TEXT NOT NULL, paid_at INTEGER, state TEXT NOT NULL,
  stage TEXT NOT NULL, stage_times TEXT NOT NULL DEFAULT '{}', settle_tx TEXT, settle_block INTEGER, verified_batch TEXT, settled_by TEXT,
  refund_tx TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY (merchant, order_id));
CREATE INDEX IF NOT EXISTS pay_state ON payments(state);
CREATE INDEX IF NOT EXISTS pay_payer ON payments(payer);
CREATE TABLE IF NOT EXISTS finality_samples (t INTEGER PRIMARY KEY, head INTEGER NOT NULL, batch INTEGER, virtual_batch INTEGER, verified_batch INTEGER,
  consolidated_block INTEGER NOT NULL, head_ts INTEGER NOT NULL, consolidated_ts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS webhook_endpoints (id TEXT PRIMARY KEY, merchant TEXT NOT NULL, url TEXT NOT NULL, secret TEXT NOT NULL,
  events TEXT NOT NULL DEFAULT '*', disabled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS webhook_deliveries (id INTEGER PRIMARY KEY AUTOINCREMENT, endpoint_id TEXT NOT NULL, event_id TEXT NOT NULL, type TEXT NOT NULL,
  payload TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL, status TEXT NOT NULL, last_status INTEGER,
  last_error TEXT, created_at INTEGER NOT NULL, delivered_at INTEGER);
CREATE INDEX IF NOT EXISTS wd_status ON webhook_deliveries(status, next_attempt_at);
CREATE UNIQUE INDEX IF NOT EXISTS wd_event ON webhook_deliveries(endpoint_id, event_id);
CREATE TABLE IF NOT EXISTS rate_limits (bucket TEXT NOT NULL, window_start INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (bucket, window_start));
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS keeper_log (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER NOT NULL, action TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS siwe_nonces (nonce TEXT PRIMARY KEY, created_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS drips (address TEXT PRIMARY KEY, ip_hash TEXT NOT NULL, amount TEXT NOT NULL, tx_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
`;

export type DB = BetterSQLite3Database<Record<string, never>> & { $client: Database.Database };

const cache = new Map<string, DB>();

/** Open (and migrate) the database; one handle per directory. `":memory:"` (tests) is a fresh DB on every call. */
export function openDb(dataDir: string): DB {
  const key = dataDir;
  const hit = dataDir === ":memory:" ? undefined : cache.get(key);
  if (hit) return hit;
  let file = ":memory:";
  if (dataDir !== ":memory:") {
    mkdirSync(dataDir, { recursive: true });
    file = resolve(dataDir, "holdfast.db");
  }
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.exec(DDL);
  const db = drizzle(sqlite) as unknown as DB;
  if (dataDir !== ":memory:") cache.set(key, db);
  return db;
}

export function kvGet(db: DB, key: string): string | null {
  const r = db.$client.prepare("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | undefined;
  return r?.value ?? null;
}
export function kvSet(db: DB, key: string, value: string) {
  db.$client.prepare("INSERT INTO kv(key, value, updated_at) VALUES(?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(key, value, Date.now());
}

export function keeperAction(db: DB, action: string, data: Record<string, unknown>) {
  db.$client
    .prepare("INSERT INTO keeper_log(t, action, data) VALUES(?, ?, ?)")
    .run(Date.now(), action, JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
  db.$client.prepare("DELETE FROM keeper_log WHERE id <= (SELECT MAX(id) - 1000 FROM keeper_log)").run();
}
