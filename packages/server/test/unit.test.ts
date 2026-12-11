/** Server units that need no chain: webhooks (HMAC, SSRF, retries), rate limits, IP hashing, sessions, delivery rule, config, logs. */
import { describe, expect, it } from "vitest";
import { Writable } from "node:stream";
import pino from "pino";
import fc from "fast-check";
import { ANVIL_KEYS } from "@aevum-kit/aevum/testing";
import {
  addEndpoint,
  backoffMs,
  checkWebhookUrl,
  clientIp,
  ConfigError,
  dailyAdd,
  decide,
  deliverDue,
  deliveryLog,
  enqueue,
  finalityNow,
  guardedLookup,
  hit,
  ipHash,
  isBlockedIp,
  loadConfig,
  MAX_RETRY_MS,
  openDb,
  readSession,
  removeEndpoint,
  sessionToken,
  settledTotal,
  paymentCounts,
  signatureHeader,
  SsrfError,
  verifyWebhook,
} from "../src";
import { freshest, maxRead, simulateFresh } from "../src/sender";

const MERCHANT = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

describe("webhook signatures", () => {
  const secret = "whsec_test";
  const body = JSON.stringify({ id: "evt_1", type: "payment.settled" });
  const now = 1_800_000_000;

  it("round-trips", () => {
    expect(verifyWebhook(secret, signatureHeader(secret, now, body), body, { nowSec: now })).toBe(true);
  });
  it("rejects a tampered body, wrong secret, stale or future timestamp, garbage header", () => {
    const h = signatureHeader(secret, now, body);
    expect(verifyWebhook(secret, h, body + " ", { nowSec: now })).toBe(false);
    expect(verifyWebhook("whsec_other", h, body, { nowSec: now })).toBe(false);
    expect(verifyWebhook(secret, h, body, { nowSec: now + 301 })).toBe(false);
    expect(verifyWebhook(secret, h, body, { nowSec: now - 301 })).toBe(false);
    expect(verifyWebhook(secret, null, body, { nowSec: now })).toBe(false);
    expect(verifyWebhook(secret, "t=abc,v1=zz", body, { nowSec: now })).toBe(false);
    expect(verifyWebhook(secret, `t=${now},v1=${"0".repeat(64)}`, body, { nowSec: now })).toBe(false);
  });
  it("rejects a replayed event id", () => {
    const seen = new Set<string>();
    const h = signatureHeader(secret, now, body);
    expect(verifyWebhook(secret, h, body, { nowSec: now, eventId: "evt_1", seen })).toBe(true);
    expect(verifyWebhook(secret, h, body, { nowSec: now, eventId: "evt_1", seen })).toBe(false);
  });
  it("property: any body change breaks the signature", () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (a, b) => {
        fc.pre(a !== b);
        return !verifyWebhook(secret, signatureHeader(secret, now, a), b, { nowSec: now });
      }),
      { numRuns: 300 },
    );
  });
});

describe("SSRF guard", () => {
  it.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1",
    "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::7f00:1", "not-an-ip",
  ])("blocks %s", (ip) => expect(isBlockedIp(ip)).toBe(true));
  it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111"])("allows %s", (ip) => expect(isBlockedIp(ip)).toBe(false));

  it.each([
    ["http://example.com/hook", /https/],
    ["https://user:pw@example.com/", /Credentials/],
    ["https://localhost/hook", /Internal/],
    ["https://metadata.google.internal/", /Internal/],
    ["https://printer.local/", /Internal/],
    ["https://127.0.0.1/", /Private/],
    ["https://2130706433/", /Private/], // decimal form of 127.0.0.1
    ["https://0x7f000001/", /Private/],
    ["https://[::1]/", /Private/],
    ["https://169.254.169.254/latest/meta-data", /Private/],
    ["https://example.com:22/", /ports/],
    ["not a url", /valid URL/],
  ])("rejects %s", (u, re) => expect(() => checkWebhookUrl(u)).toThrow(re));
  it("accepts a public https URL", () => expect(checkWebhookUrl("https://example.com/hooks/holdfast").hostname).toBe("example.com"));

  it("refuses at connect time when DNS resolves to a private address (rebinding)", async () => {
    const err = await new Promise<Error | null>((resolve) => guardedLookup("localhost", {}, (e) => resolve(e)));
    expect(err).toBeInstanceOf(SsrfError);
  });
});

describe("webhook queue", () => {
  it("retries with backoff, marks delivered on 2xx, gives up after 24 h", async () => {
    const db = openDb(":memory:");
    const ep = addEndpoint(db, MERCHANT, "https://example.com/a");
    expect(enqueue(db, MERCHANT, "payment.paid", "evt_a", { x: 1 }, 0)).toBe(1);
    expect(enqueue(db, MERCHANT, "payment.paid", "evt_a", { x: 1 }, 0)).toBe(0); // idempotent per event
    const seen: Array<Record<string, string>> = [];
    let status = 500;
    const post = async (_u: string, b: string, h: Record<string, string>) => {
      seen.push(h);
      expect(verifyWebhook(ep.secret, h["Holdfast-Signature"], b, { nowSec: Number(h["Holdfast-Signature"].split(",")[0].slice(2)) })).toBe(true);
      return { status };
    };
    let r = await deliverDue(db, post, 0);
    expect(r).toEqual({ attempted: 1, delivered: 0, failed: 0 });
    r = await deliverDue(db, post, 5_000); // not due yet
    expect(r.attempted).toBe(0);
    status = 200;
    r = await deliverDue(db, post, backoffMs(1));
    expect(r.delivered).toBe(1);
    expect(seen[0]["Holdfast-Event-Id"]).toBe("evt_a");
    const log = deliveryLog(db, MERCHANT) as Array<{ status: string; attempts: number }>;
    expect(log[0]).toMatchObject({ status: "delivered", attempts: 2 });

    enqueue(db, MERCHANT, "payment.settled", "evt_b", {}, 0);
    status = 503;
    let t = 0;
    let failed = 0;
    for (let i = 0; i < 60 && !failed; i++) {
      const x = await deliverDue(db, post, t);
      failed += x.failed;
      t += 3600_000;
    }
    expect(failed).toBe(1);
    expect(t).toBeLessThanOrEqual(MAX_RETRY_MS + 2 * 3600_000);
  });
  it("backoff grows and is capped at 1 h", () => {
    expect(backoffMs(1)).toBe(10_000);
    expect(backoffMs(2)).toBe(20_000);
    expect(backoffMs(20)).toBe(3600_000);
  });
  it("endpoints are per merchant and capped at 5", () => {
    const db = openDb(":memory:");
    const ids = Array.from({ length: 5 }, (_, i) => addEndpoint(db, MERCHANT, `https://example.com/${i}`).id);
    expect(() => addEndpoint(db, MERCHANT, "https://example.com/6")).toThrow(/At most 5/);
    expect(removeEndpoint(db, "0x0000000000000000000000000000000000000001", ids[0])).toBe(false); // another merchant cannot delete it
    expect(removeEndpoint(db, MERCHANT, ids[0])).toBe(true);
  });
});

describe("rate limits and IPs", () => {
  it("fixed window", () => {
    const db = openDb(":memory:");
    const t = 1_800_000_000_000;
    for (let i = 0; i < 3; i++) expect(hit(db, "b", 60, 3, t)).toBe(true);
    expect(hit(db, "b", 60, 3, t)).toBe(false);
    expect(hit(db, "b", 60, 3, t + 60_000)).toBe(true);
  });
  it("daily caps reset per UTC day", () => {
    const db = openDb(":memory:");
    const t = Date.UTC(2026, 11, 9, 12);
    expect(dailyAdd(db, "x", 2n, 3n, t)).toBe(true);
    expect(dailyAdd(db, "x", 2n, 3n, t)).toBe(false);
    expect(dailyAdd(db, "x", 2n, 3n, t + 86400_000)).toBe(true);
  });
  it("never trusts the client-written first X-Forwarded-For entry", () => {
    const h = new Headers({ "x-forwarded-for": "6.6.6.6, 9.9.9.9" });
    expect(clientIp(h)).toBe("9.9.9.9");
    expect(clientIp(new Headers({ "fly-client-ip": "1.2.3.4", "x-forwarded-for": "6.6.6.6" }), "fly-client-ip")).toBe("1.2.3.4");
  });
  it("stores only salted hashes", () => {
    const a = ipHash("1.2.3.4", "salt-a");
    expect(a).not.toContain("1.2.3.4");
    expect(a).not.toBe(ipHash("1.2.3.4", "salt-b"));
    expect(a).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe("merchant session cookie", () => {
  it("valid, tampered, wrong secret, expired", () => {
    const t = sessionToken("s1", MERCHANT);
    expect(readSession("s1", t)).toBe(MERCHANT);
    expect(readSession("s2", t)).toBeNull();
    expect(readSession("s1", t.replace(MERCHANT.toLowerCase().slice(2, 6), "ffff"))).toBeNull();
    expect(readSession("s1", sessionToken("s1", MERCHANT, -10))).toBeNull();
    expect(readSession("s1", "garbage")).toBeNull();
    expect(readSession("s1", undefined)).toBeNull();
  });
});

describe("delivery rule (policy matrix)", () => {
  const policy = { instantDeliveryMax: 50_000n, maxUnsettledPerPayer: 200_000n };
  const p = (state: number, amount: bigint) => ({ payer: MERCHANT as `0x${string}`, amount, state, paidBlock: 1n, paidAt: 1n });
  it.each([
    ["unpaid", 0, 10_000n, 0n, 0n, false, "wait"],
    ["small, Paid", 1, 10_000n, 10_000n, 0n, false, "instant"],
    ["at instant max", 1, 50_000n, 50_000n, 0n, false, "instant"],
    ["above instant max", 1, 50_001n, 50_001n, 0n, false, "wait"],
    ["small but payer exposure over cap", 1, 10_000n, 210_000n, 0n, false, "wait"],
    ["small but known losses push over cap", 1, 10_000n, 150_000n, 60_000n, false, "wait"],
    ["large, Settled but batch not verified", 2, 500_000n, 0n, 0n, false, "wait"],
    ["large, Settled and verified", 2, 500_000n, 0n, 0n, true, "settled"],
    ["refunded", 3, 10_000n, 0n, 0n, true, "wait"],
  ] as const)("%s → %s", (_n, state, amount, unsettled, loss, verified, want) => {
    expect(decide(p(state, amount), policy, unsettled, loss, verified)).toBe(want);
  });
});

describe("config", () => {
  const base = { AEVUM_RPC_URL: "https://rpc-test.qday.info", CHAIN_ID: "44005", ESCROW_ADDRESS: MERCHANT, WEBHOOK_SIGNING_SALT: "x".repeat(20), ESCROW_DEPLOY_BLOCK: "0" };
  it("refuses anvil's public keys on Aevum testnet", () => {
    expect(() => loadConfig({ ...base, RELAYER_PRIVATE_KEY: ANVIL_KEYS[0] })).toThrow(/anvil/);
    expect(() => loadConfig({ ...base, CHAIN_ID: "31337", RELAYER_PRIVATE_KEY: ANVIL_KEYS[0] })).not.toThrow();
  });
  it("explains what is missing", () => {
    expect(() => loadConfig({})).toThrow(/\.env\.example/);
  });
  it("uses Render's RENDER_EXTERNAL_URL as the public URL unless PUBLIC_BASE_URL is set", () => {
    expect(loadConfig({ ...base, RENDER_EXTERNAL_URL: "https://holdfast.onrender.com" }).PUBLIC_BASE_URL).toBe("https://holdfast.onrender.com");
    expect(loadConfig({ ...base, RENDER_EXTERNAL_URL: "https://holdfast.onrender.com", PUBLIC_BASE_URL: "https://pay.example" }).PUBLIC_BASE_URL).toBe("https://pay.example");
    expect(loadConfig(base).PUBLIC_BASE_URL).toBe("http://localhost:3000");
  });
});

describe("logs", () => {
  it("redact keys, signatures and secrets", () => {
    let out = "";
    const sink = new Writable({ write: (c, _e, cb) => ((out += c.toString()), cb()) });
    const l = pino({ redact: { paths: ["*.privateKey", "*.signature", "*.secret", "privateKey", "secret"], censor: "[redacted]" } }, sink);
    l.info({ privateKey: ANVIL_KEYS[0], auth: { signature: "0xdead", privateKey: ANVIL_KEYS[1] }, ep: { secret: "whsec_x" } }, "x");
    expect(out).not.toContain(ANVIL_KEYS[0].slice(2));
    expect(out).not.toContain(ANVIL_KEYS[1].slice(2));
    expect(out).not.toContain("0xdead");
    expect(out).not.toContain("whsec_x");
  });
});

describe("reads against an RPC pool of nodes at different heights", () => {
  // Each call answers like a different node: some lag behind.
  const pool = <T>(answers: Array<T | Error>) => {
    let i = 0;
    return async () => {
      const a = answers[i++ % answers.length]!;
      if (a instanceof Error) throw a;
      return a;
    };
  };

  it("maxRead takes the highest nonce, ignoring a failing node", async () => {
    expect(await maxRead(pool<bigint>([4n, new Error("down"), 6n]))).toBe(6n);
  });

  it("freshest takes the most advanced payment state when one node lags", async () => {
    const p = await freshest(pool([{ state: 0 }, { state: 1 }, { state: 0 }]), (x) => x.state, 3, 1);
    expect(p.state).toBe(1);
  });

  it("freshest retries while every node still says unpaid, then sees the payment", async () => {
    let calls = 0;
    const read = async () => ({ state: ++calls > 3 ? 1 : 0 });
    const p = await freshest(read, (x) => x.state, 3, 4, 1);
    expect(p.state).toBe(1);
    expect(calls).toBe(6);
  });

  it("freshest gives up after its tries and reports what the chain says (unpaid)", async () => {
    const p = await freshest(async () => ({ state: 0 }), (x) => x.state, 2, 3, 1);
    expect(p.state).toBe(0);
  });

  it("simulateFresh believes a revert only after repeated tries", async () => {
    let n = 0;
    await expect(simulateFresh(async () => { if (++n < 3) throw new Error("stale"); return "ok"; }, 3, 1)).resolves.toBe("ok");
    await expect(simulateFresh(async () => { throw new Error("really reverts"); }, 2, 1)).rejects.toThrow("really reverts");
  });
});

describe("chain halt", () => {
  // A fake source and RPC: head block 100 stamped `headTs`, verified block 50.
  const fake = (name: "cdk" | "sim", headTs: number) =>
    ({
      source: { name, chainStatus: async () => ({ head: 100n, batch: 10n, virtualBatch: 9n, verifiedBatch: 5n, consolidatedBlock: 50n }) },
      rpc: { batch: async () => [{ timestamp: "0x" + headTs.toString(16) }, { timestamp: "0x" + (headTs - 600).toString(16) }] },
    }) as unknown as Parameters<typeof finalityNow>[0];
  const T = 1_800_000_000;

  it("flags the real chain as halted only after more than a minute without a block", async () => {
    expect((await finalityNow(fake("cdk", T - 30), undefined, T * 1000)).halted).toBe(false);
    const r = await finalityNow(fake("cdk", T - 61), undefined, T * 1000 + 10_000);
    expect(r.halted).toBe(true);
    expect(r.headAgeSec).toBe(71);
  });

  it("never on the simulator, and a head stamped ahead of this clock counts as fresh", async () => {
    expect((await finalityNow(fake("sim", T - 3600), undefined, T * 1000 + 20_000)).halted).toBe(false);
    const ahead = await finalityNow(fake("cdk", T + 40), undefined, T * 1000 + 30_000);
    expect(ahead).toMatchObject({ halted: false, headAgeSec: 0 });
  });
});

describe("merchant settled total", () => {
  it("sums only this merchant's Settled payments, as bigint, whatever the address case", () => {
    const db = openDb(":memory:");
    const ins = db.$client.prepare(
      `INSERT INTO payments (merchant, order_id, payer, amount, paid_tx, paid_block, paid_block_hash, state, stage, updated_at)
       VALUES (?, ?, '0xp', ?, '0xt', 1, '0xh', ?, 'X', 0)`,
    );
    const m = "0x00000000000000000000000000000000000000aa";
    ins.run(m, "1", "500000000000000000", "Settled");
    ins.run(m, "2", "9007199254740993000", "Settled"); // past 2^53: must not lose precision
    ins.run(m, "3", "1000000000000000000", "Paid");
    ins.run(m, "4", "1000000000000000000", "Refunded");
    ins.run("0x00000000000000000000000000000000000000bb", "5", "7", "Settled");
    expect(settledTotal(db, m.toUpperCase().replace("0X", "0x"))).toEqual({ amount: 9507199254740993000n, count: 2 });
    expect(settledTotal(db, "0x00000000000000000000000000000000000000cc")).toEqual({ amount: 0n, count: 0 });
  });
});

describe("proof payment counts", () => {
  it("counts every indexed payment by state, past any display limit", () => {
    const db = openDb(":memory:");
    const ins = db.$client.prepare(
      `INSERT INTO payments (merchant, order_id, payer, amount, paid_tx, paid_block, paid_block_hash, state, stage, updated_at)
       VALUES ('0xm', ?, '0xp', '1', '0xt', 1, '0xh', ?, 'X', 0)`,
    );
    for (let i = 0; i < 57; i++) ins.run(String(i), i < 2 ? "Settled" : i < 3 ? "Refunded" : "Paid");
    expect(paymentCounts(db)).toEqual({ total: 57, paid: 54, settled: 2, refunded: 1, reorged: 0 });
    expect(paymentCounts(openDb(":memory:"))).toEqual({ total: 0, paid: 0, settled: 0, refunded: 0, reorged: 0 });
  });
});
