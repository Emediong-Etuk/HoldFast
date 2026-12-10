/**
 * The x402-like wire format of the Holdfast agent rail (`scheme: "holdfast-exact"`).
 *
 *   GET resource            -> 402 + PaymentRequired (JSON body)
 *   GET resource, X-PAYMENT -> 200 + data + X-PAYMENT-RESPONSE      (delivered: instant tier or Settled)
 *                           -> 202 + Retry-After + X-PAYMENT-RESPONSE (paid, waiting for Settled)
 *                           -> 402 + PaymentRequired with `error`  (payment rejected)
 *
 * X-PAYMENT is base64url(JSON PaymentPayload). The payer signs two things locally:
 *  - an EIP-3009 ReceiveWithAuthorization for exactly the quote amount to the escrow, with the per-order nonce;
 *  - an EIP-191 `holdfast:deliver:<merchant>:<orderId>` message, so only the payer can collect the data
 *    (the 3009 signature becomes public in calldata, so it cannot prove who is asking).
 */
import { z } from "zod";
import { zAddress, zBytes32, zHexSig, zUint, QuoteSchema, MemoSchema, AuthorizationSchema } from "./index";

export const X402_VERSION = 1;
export const HOLDFAST_SCHEME = "holdfast-exact";
export const AEVUM_NETWORK = "aevum-testnet";

const SignedQuoteJson = z.object({
  quote: QuoteSchema,
  merchantSig: zHexSig,
  memo: MemoSchema,
  chainId: z.number().int(),
  escrow: zAddress,
});

export const PaymentRequiredSchema = z.object({
  x402Version: z.literal(X402_VERSION),
  error: z.string().max(500).optional(),
  accepts: z
    .array(
      z.object({
        scheme: z.literal(HOLDFAST_SCHEME),
        network: z.literal(AEVUM_NETWORK),
        chainId: z.number().int(),
        asset: zAddress,
        payTo: zAddress,
        maxAmountRequired: zUint,
        resource: z.string().max(500),
        description: z.string().max(500),
        mimeType: z.string().max(100),
        maxTimeoutSeconds: z.number().int().positive(),
        quote: SignedQuoteJson,
        /** The EIP-3009 typed data to sign; the payer fills `from`, `validAfter` and `validBefore`. */
        authorization: z.object({
          primaryType: z.literal("ReceiveWithAuthorization"),
          domain: z.object({ name: z.string().max(50), version: z.string().max(10), chainId: z.number().int(), verifyingContract: zAddress }),
          message: z.object({ to: zAddress, value: zUint, nonce: zBytes32 }),
          minValidForSeconds: z.number().int().positive(),
          maxValidForSeconds: z.number().int().positive(),
        }),
        deliverMessage: z.string().max(200),
        /** The merchant's policy, read from chain at the time of the 402. */
        policy: z.object({
          keeper: zAddress,
          minHoldSeconds: z.number().int(),
          settleStage: z.number().int(),
          instantDeliveryMax: zUint,
          maxUnsettledPerPayer: zUint,
        }),
        delivery: z.enum(["instant-if-policy", "on-settled"]),
      }),
    )
    .min(1)
    .max(4),
});
export type PaymentRequired = z.output<typeof PaymentRequiredSchema>;
export type PaymentRequirement = PaymentRequired["accepts"][number];

export const PaymentPayloadSchema = z.object({
  x402Version: z.literal(X402_VERSION),
  scheme: z.literal(HOLDFAST_SCHEME),
  network: z.literal(AEVUM_NETWORK),
  payload: z.object({
    signedQuote: SignedQuoteJson,
    authorization: AuthorizationSchema,
    deliverSignature: zHexSig,
  }),
});
export type PaymentPayload = z.output<typeof PaymentPayloadSchema>;

export const PaymentResponseSchema = z.object({
  success: z.boolean(),
  network: z.literal(AEVUM_NETWORK),
  txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).nullable(),
  merchant: zAddress,
  orderId: zBytes32,
  payer: zAddress,
  stage: z.string().max(20),
  tier: z.enum(["instant", "settled", "pending"]),
  etaSec: z.number().nullable(),
  receipt: z.string().max(300),
  /** While held (202): why delivery waits for Settled, in one sentence. */
  hold: z.string().max(300).optional(),
});
export type PaymentResponse = z.output<typeof PaymentResponseSchema>;
