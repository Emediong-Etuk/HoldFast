/** Relayer checks, drip rules and SIWE against anvil + AevumSim (real signatures, real reverts). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { erc20Abi, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createSiweMessage } from "viem/siwe";
import { holdfastEscrowAbi } from "@aevum-kit/aevum";
import { ANVIL_KEYS, deployLocal, type Deployed } from "@aevum-kit/aevum/testing";
import { authorizationFor, receiveAuthTypedData, ZERO_ADDRESS, type SignedQuote } from "@holdfast/quotes";
import { buildClients, drip, loadConfig, newNonce, openDb, PRODUCTS, relayPay, signDemoQuote, verifySiwe, type Clients, type Config, type DB } from "../src";

let d: Deployed;
let c: Config;
let cl: Clients;
let db: DB;
let ip = 0;
const nextIp = () => `ip-${ip++}`;
const H6 = 6 * 3600;

async function buyer(amount = 5_000_000n) {
  const a = privateKeyToAccount(generatePrivateKey());
  if (amount) await d.mint(a.address, amount);
  return a;
}
async function authFor(sq: SignedQuote, b: ReturnType<typeof privateKeyToAccount>, validBefore = BigInt(Math.floor(Date.now() / 1000) + H6), override: Partial<{ value: bigint; to: `0x${string}` }> = {}) {
  const a = { ...authorizationFor(c.ESCROW_ADDRESS, sq.quote, b.address, validBefore), ...override };
  const signature = await b.signTypedData(receiveAuthTypedData(c.CHAIN_ID, c.TUSD8_ADDRESS, a));
  return { from: b.address, validAfter: 0n, validBefore, signature };
}

beforeAll(async () => {
  d = await deployLocal();
  c = loadConfig({
    AEVUM_RPC_URL: d.anvil.url,
    CHAIN_ID: String(d.anvil.chainId),
    TUSD8_ADDRESS: d.token,
    ESCROW_ADDRESS: d.escrow,
    ESCROW_DEPLOY_BLOCK: "0",
    RELAYER_PRIVATE_KEY: ANVIL_KEYS[2],
    DEMO_MERCHANT_PRIVATE_KEY: ANVIL_KEYS[1],
    DATA_DIR: ":memory:",
    FINALITY_SOURCE: "finalized-tag",
    WEBHOOK_SIGNING_SALT: "test-salt-0123456789",
    RELAYER_DAILY_TX_LIMIT: "1000",
  });
  cl = await buildClients(c);
  db = openDb(":memory:");
  await d.mint(privateKeyToAccount(ANVIL_KEYS[1]).address, 100_000_000n);
}, 120_000);
afterAll(async () => d?.anvil.stop());

describe("relayer checks", () => {
  it("relays a valid authorization and the order is Paid on chain", async () => {
    const b = await buyer();
    const sq = await signDemoQuote(c, PRODUCTS[0]);
    const r = await relayPay(c, cl, db, sq, await authFor(sq, b), { ipHash: nextIp() });
    await d.pub.waitForTransactionReceipt({ hash: r.txHash });
    const p = await d.pub.readContract({ address: d.escrow, abi: holdfastEscrowAbi, functionName: "paymentOf", args: [sq.quote.merchant, sq.quote.orderId] });
    expect(p.state).toBe(1);
  });

  const reject = async (mut: (sq: SignedQuote) => Promise<[SignedQuote, Awaited<ReturnType<typeof authFor>>]>, code: RegExp) => {
    const sq = await signDemoQuote(c, PRODUCTS[0]);
    const [q2, a2] = await mut(sq);
    await expect(relayPay(c, cl, db, q2, a2, { ipHash: nextIp() })).rejects.toMatchObject({ code: expect.stringMatching(code) });
  };

  it("wrong chain", async () => reject(async (sq) => [{ ...sq, chainId: 44005 }, await authFor(sq, await buyer())], /wrong_chain/));
  it("wrong escrow", async () => reject(async (sq) => [{ ...sq, escrow: ZERO_ADDRESS }, await authFor(sq, await buyer())], /wrong_escrow/));
  it("expired quote", async () =>
    reject(async () => {
      const sq = await signDemoQuote(c, PRODUCTS[0], undefined, -60);
      return [sq, await authFor(sq, await buyer())];
    }, /quote_expired/));
  it("tampered amount (merchant signature no longer valid)", async () => reject(async (sq) => [{ ...sq, quote: { ...sq.quote, amount: 1n } }, await authFor(sq, await buyer())], /bad_merchant_signature/));
  it("quote reserved for another payer", async () =>
    reject(async () => {
      const sq = await signDemoQuote(c, PRODUCTS[0], privateKeyToAccount(generatePrivateKey()).address);
      return [sq, await authFor(sq, await buyer())];
    }, /wrong_payer/));
  it("authorization for a different amount", async () => reject(async (sq) => [sq, await authFor(sq, await buyer(), undefined, { value: 1n })], /bad_payer_signature/));
  it("authorization to someone other than the escrow", async () => reject(async (sq) => [sq, await authFor(sq, await buyer(), undefined, { to: "0x000000000000000000000000000000000000dEaD" })], /bad_payer_signature/));
  it("authorization window too short for the watchtower", async () => reject(async (sq) => [sq, await authFor(sq, await buyer(), BigInt(Math.floor(Date.now() / 1000) + 60))], /auth_window_short/));
  it("authorization window longer than 24 h", async () => reject(async (sq) => [sq, await authFor(sq, await buyer(), BigInt(Math.floor(Date.now() / 1000) + 3 * 86400))], /auth_window_long/));
  it("payer without funds fails simulation (no tx sent)", async () => {
    const before = await d.pub.getTransactionCount({ address: cl.relayer!.account.address });
    await reject(async (sq) => [sq, await authFor(sq, await buyer(0n))], /.+/);
    expect(await d.pub.getTransactionCount({ address: cl.relayer!.account.address })).toBe(before);
  });
  it("already paid / in flight: never two transactions for one order", async () => {
    const b = await buyer();
    const sq = await signDemoQuote(c, PRODUCTS[0]);
    const a = await authFor(sq, b);
    const [r1, r2] = await Promise.allSettled([relayPay(c, cl, db, sq, a, { ipHash: nextIp() }), relayPay(c, cl, db, sq, a, { ipHash: nextIp() })]);
    expect([r1.status, r2.status].sort()).toEqual(["fulfilled", "rejected"]);
    const rej = (r1.status === "rejected" ? r1 : r2) as PromiseRejectedResult;
    expect(rej.reason.code).toMatch(/in_flight|already_paid/);
    await d.pub.waitForTransactionReceipt({ hash: ((r1.status === "fulfilled" ? r1 : r2) as PromiseFulfilledResult<{ txHash: Hex }>).value.txHash });
    await expect(relayPay(c, cl, db, sq, a, { ipHash: nextIp() })).rejects.toMatchObject({ code: expect.stringMatching(/already_paid|in_flight/) });
  });
  it("per-payer rate limit", async () => {
    const b = await buyer();
    const codes: string[] = [];
    for (let i = 0; i < 7; i++) {
      const sq = await signDemoQuote(c, PRODUCTS[0]);
      await relayPay(c, cl, db, sq, await authFor(sq, b), { ipHash: nextIp() }).catch((e) => codes.push(e.code));
    }
    expect(codes).toContain("rate_limited");
  });
});

describe("drip rules", () => {
  it("funds a brand-new burner with exactly the product price, once", async () => {
    const to = privateKeyToAccount(generatePrivateKey()).address;
    const r = await drip(c, cl, db, to, "pulse", nextIp());
    await d.pub.waitForTransactionReceipt({ hash: r.txHash });
    expect(await d.pub.readContract({ address: d.token, abi: erc20Abi, functionName: "balanceOf", args: [to] })).toBe(10_000n);
    await expect(drip(c, cl, db, to, "pulse", nextIp())).rejects.toMatchObject({ code: "already_dripped" });
  });
  it("refuses a wallet that already has funds or history", async () => {
    const b = await buyer(1n);
    await expect(drip(c, cl, db, b.address, "pulse", nextIp())).rejects.toMatchObject({ code: "not_a_burner" });
  });
  it("one per IP per 10 minutes", async () => {
    const ipx = nextIp();
    const r = await drip(c, cl, db, privateKeyToAccount(generatePrivateKey()).address, "pulse", ipx);
    await d.pub.waitForTransactionReceipt({ hash: r.txHash });
    await expect(drip(c, cl, db, privateKeyToAccount(generatePrivateKey()).address, "pulse", ipx)).rejects.toMatchObject({ code: "rate_limited" });
  });
  it("global daily cap", async () => {
    const c2 = { ...c, DRIP_DAILY_CAP: 600_000n };
    const db2 = openDb(":memory:");
    const r = await drip(c2, cl, db2, privateKeyToAccount(generatePrivateKey()).address, "dataset", nextIp());
    await d.pub.waitForTransactionReceipt({ hash: r.txHash });
    await expect(drip(c2, cl, db2, privateKeyToAccount(generatePrivateKey()).address, "dataset", nextIp())).rejects.toMatchObject({ code: "daily_cap" });
  });
  it("unknown product", async () => {
    await expect(drip(c, cl, db, privateKeyToAccount(generatePrivateKey()).address, "yacht", nextIp())).rejects.toMatchObject({ code: "unknown_product" });
  });
});

describe("SIWE", () => {
  const signIn = async (domain: string, nonce: string, acct = privateKeyToAccount(generatePrivateKey())) => {
    const message = createSiweMessage({ address: acct.address, chainId: c.CHAIN_ID, domain, nonce, uri: `https://${domain}`, version: "1", issuedAt: new Date() });
    return { acct, message, signature: await acct.signMessage({ message }) };
  };
  it("accepts a fresh nonce once", async () => {
    const nonce = newNonce(db);
    const s = await signIn("holdfast.test", nonce);
    expect(await verifySiwe(cl, db, s.message, s.signature, "holdfast.test")).toBe(s.acct.address);
    await expect(verifySiwe(cl, db, s.message, s.signature, "holdfast.test")).rejects.toMatchObject({ code: "bad_siwe" });
  });
  it("rejects another domain, an unknown nonce, and a wrong signer", async () => {
    const s1 = await signIn("evil.test", newNonce(db));
    await expect(verifySiwe(cl, db, s1.message, s1.signature, "holdfast.test")).rejects.toMatchObject({ code: "bad_siwe" });
    const s2 = await signIn("holdfast.test", "abcdef0123456789abcdef01");
    await expect(verifySiwe(cl, db, s2.message, s2.signature, "holdfast.test")).rejects.toMatchObject({ code: "bad_siwe" });
    const s3 = await signIn("holdfast.test", newNonce(db));
    const other = privateKeyToAccount(generatePrivateKey());
    await expect(verifySiwe(cl, db, s3.message, await other.signMessage({ message: s3.message }), "holdfast.test")).rejects.toMatchObject({ code: "bad_siwe" });
  });
});
