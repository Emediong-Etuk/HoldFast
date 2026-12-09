import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { parseSignature, recoverTypedDataAddress, type Address } from "viem";
import { holdfastEscrowAbi } from "@aevum-kit/aevum";
import { deployLocal, type Deployed, ANVIL_KEYS, artifact } from "@aevum-kit/aevum/testing";
import {
  authorizationFor,
  authorizationNonce,
  canonicalJson,
  decodeSignedQuote,
  encodeSignedQuote,
  formatTusd8,
  memoHashOf,
  parseTusd8,
  policyTypedData,
  quoteDigest,
  quoteTypedData,
  randomOrderId,
  receiveAuthTypedData,
  ZERO_ADDRESS,
  type Quote,
} from "../src";

let d: Deployed;
beforeAll(async () => {
  d = await deployLocal();
});
afterAll(async () => {
  await d?.anvil.stop();
});

const merchant = privateKeyToAccount(ANVIL_KEYS[1]);

function q(over: Partial<Quote> = {}): Quote {
  return {
    merchant: merchant.address,
    orderId: randomOrderId(),
    amount: 50_000n,
    payer: ZERO_ADDRESS,
    validUntil: BigInt(Math.floor(Date.now() / 1000) + 3600),
    memoHash: memoHashOf({ item: "license", price: "0.05", delivery: "instant-if-policy" }),
    ...over,
  };
}

describe("typed-data parity with the contract (eth_call on anvil)", () => {
  it("quoteDigest == HoldfastEscrow.quoteDigest", async () => {
    for (let i = 0; i < 5; i++) {
      const quote = q({ amount: BigInt(i * 1234 + 1), payer: i % 2 ? merchant.address : ZERO_ADDRESS });
      const onchain = await d.pub.readContract({ address: d.escrow, abi: holdfastEscrowAbi, functionName: "quoteDigest", args: [quote] });
      expect(quoteDigest(d.anvil.chainId, d.escrow, quote)).toBe(onchain);
    }
  });

  it("authorizationNonce == HoldfastEscrow.authorizationNonce", async () => {
    const id = randomOrderId();
    const onchain = await d.pub.readContract({ address: d.escrow, abi: holdfastEscrowAbi, functionName: "authorizationNonce", args: [merchant.address, id] });
    expect(authorizationNonce(d.escrow, merchant.address, id)).toBe(onchain);
  });

  it("policy digest == HoldfastEscrow.policyDigest", async () => {
    const p = { keeper: merchant.address, minHoldSeconds: 10, settleStage: 3, instantDeliveryMax: 50_000n, maxUnsettledPerPayer: 200_000n };
    const td = policyTypedData(d.anvil.chainId, d.escrow, merchant.address, p, 0n, 999n);
    const sig = await merchant.signTypedData(td);
    expect(await recoverTypedDataAddress({ ...td, signature: sig })).toBe(merchant.address);
    const onchain = await d.pub.readContract({ address: d.escrow, abi: holdfastEscrowAbi, functionName: "policyDigest", args: [merchant.address, p, 0n, 999n] });
    const { hashTypedData } = await import("viem");
    expect(hashTypedData(td)).toBe(onchain);
  });

  it("a TS-signed quote + EIP-3009 auth pays on chain", async () => {
    const buyer = privateKeyToAccount(generatePrivateKey());
    await d.mint(buyer.address, 1_000_000n);
    const quote = q();
    const merchantSig = await merchant.signTypedData(quoteTypedData(d.anvil.chainId, d.escrow, quote));
    const auth = authorizationFor(d.escrow, quote, buyer.address, BigInt(Math.floor(Date.now() / 1000) + 7200));
    const authSig = await buyer.signTypedData(receiveAuthTypedData(d.anvil.chainId, d.token, auth));
    const { v, r, s } = parseSignature(authSig);
    const relayer = d.wallet(privateKeyToAccount(ANVIL_KEYS[2]));
    const hash = await relayer.writeContract({
      address: d.escrow,
      abi: holdfastEscrowAbi,
      functionName: "payWithAuthorization",
      args: [quote, merchantSig, buyer.address, 0n, auth.validBefore, Number(v), r, s],
      type: "legacy",
    });
    const rc = await d.pub.waitForTransactionReceipt({ hash });
    expect(rc.status).toBe("success");
    const p = await d.pub.readContract({ address: d.escrow, abi: holdfastEscrowAbi, functionName: "paymentOf", args: [merchant.address, quote.orderId] });
    expect(p.state).toBe(1);
    expect(p.payer).toBe(buyer.address as Address);
  });

  it("ABI in packages/aevum matches the compiled artifact", () => {
    expect(JSON.stringify(artifact("HoldfastEscrow").abi)).toBe(JSON.stringify(holdfastEscrowAbi));
  });
});

describe("encodings", () => {
  it("signed quote round-trips through a URL fragment", async () => {
    const quote = q();
    const merchantSig = await merchant.signTypedData(quoteTypedData(44005, merchant.address, quote));
    const enc = encodeSignedQuote({ quote, merchantSig, chainId: 44005, escrow: merchant.address, memo: { item: "x", price: "0.05" } });
    expect(enc).toMatch(/^[A-Za-z0-9_-]+$/);
    const dec = decodeSignedQuote(enc);
    expect(dec.quote.amount).toBe(quote.amount);
    expect(dec.quote.orderId).toBe(quote.orderId.toLowerCase());
    expect(dec.merchantSig).toBe(merchantSig);
  });

  it("rejects malformed links", () => {
    expect(() => decodeSignedQuote("not-base64!!")).toThrow();
    expect(() => decodeSignedQuote(btoa(JSON.stringify({ quote: { amount: "-1" } })))).toThrow();
    expect(() => decodeSignedQuote("a".repeat(5000))).toThrow();
  });

  it("canonical JSON is key-order independent", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
    expect(memoHashOf({ a: "1", b: "2" })).toBe(memoHashOf({ b: "2", a: "1" }));
  });

  it("parses and formats tUSD8 amounts", () => {
    expect(parseTusd8("0.05")).toBe(50_000n);
    expect(parseTusd8("1")).toBe(1_000_000n);
    expect(parseTusd8("0.000001")).toBe(1n);
    expect(() => parseTusd8("0.0000001")).toThrow();
    expect(() => parseTusd8("-1")).toThrow();
    expect(formatTusd8(50_000n)).toBe("0.05");
    expect(formatTusd8(1_000_000n)).toBe("1");
    expect(formatTusd8(1n)).toBe("0.000001");
  });

  it("order ids are random 32 bytes", () => {
    const a = randomOrderId();
    expect(a).toMatch(/^0x[0-9a-f]{64}$/);
    expect(randomOrderId()).not.toBe(a);
  });
});
