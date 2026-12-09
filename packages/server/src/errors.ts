/** Errors with a plain-language message and a next step, safe to show to users. */
export class HoldfastError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
    readonly hint?: string,
  ) {
    super(message);
    this.name = "HoldfastError";
  }
  toJSON() {
    return { error: this.code, message: this.message, hint: this.hint };
  }
}

/** Map escrow / token custom errors (from a revert) to plain language. */
export function explainRevert(e: unknown): HoldfastError {
  const msg = (e as { shortMessage?: string; message?: string })?.shortMessage ?? (e as Error)?.message ?? String(e);
  const name = (e as { cause?: { data?: { errorName?: string } } })?.cause?.data?.errorName ?? msg.match(/reverted with the following reason:\s*\n?(\w+)|error (\w+)\(/)?.[1] ?? "";
  const has = (s: string) => name === s || msg.includes(s);
  if (has("QuoteExpired")) return new HoldfastError("quote_expired", "This quote has expired.", 409, "Ask the merchant for a new payment link.");
  if (has("AlreadyPaid")) return new HoldfastError("already_paid", "This order is already paid.", 409, "Open the receipt to follow it.");
  if (has("QuoteIsCancelled")) return new HoldfastError("quote_cancelled", "The merchant cancelled this quote.", 409, "Ask the merchant for a new link.");
  if (has("InvalidMerchantSignature")) return new HoldfastError("bad_merchant_signature", "The merchant's signature on this quote is not valid.", 400, "The link may have been altered. Ask the merchant for a new one.");
  if (has("WrongPayer")) return new HoldfastError("wrong_payer", "This quote is reserved for a different payer.", 403, "Pay from the address the merchant named.");
  if (has("AuthorizationExpired") || has("authorization is expired")) return new HoldfastError("auth_expired", "Your payment signature has expired.", 409, "Sign again.");
  if (has("AuthorizationUsedAlready") || has("authorization is used or canceled")) return new HoldfastError("auth_used", "This payment signature was already used or cancelled.", 409, "Sign again for a new order.");
  if (has("InvalidSignature") || has("invalid signature")) return new HoldfastError("bad_payer_signature", "Your payment signature does not match the order.", 400, "Sign again with the same wallet.");
  if (has("transfer amount exceeds balance") || has("ERC20InsufficientBalance")) return new HoldfastError("insufficient_balance", "Not enough tUSD8 in the paying wallet.", 402, "Top up tUSD8 from the faucet, then try again.");
  if (has("ExactAmountNotReceived")) return new HoldfastError("amount_mismatch", "The escrow did not receive exactly the quoted amount.", 400);
  if (has("NotAuthorizedToSettle")) return new HoldfastError("not_authorized", "Only the merchant or its keeper can settle before 24 hours.", 403);
  if (has("HoldNotElapsed")) return new HoldfastError("hold_not_elapsed", "The merchant's minimum hold has not passed yet.", 409, "Try again in a few seconds.");
  if (has("NotPaid")) return new HoldfastError("not_paid", "This order is not in the Paid state.", 409);
  if (has("InvalidPolicySignature")) return new HoldfastError("bad_policy_signature", "The policy signature is not the merchant's.", 400, "Sign again with the merchant wallet.");
  if (has("SignatureExpired")) return new HoldfastError("policy_sig_expired", "The policy signature expired.", 409, "Sign again.");
  if (has("InvalidPolicy")) return new HoldfastError("invalid_policy", "Policy values are out of range (hold ≤ 24 h, stage 2 or 3).", 400);
  return new HoldfastError("simulation_failed", "The transaction would fail on chain.", 400, msg.slice(0, 200));
}
