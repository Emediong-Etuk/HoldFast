# Threat model

Holdfast moves other people's money, so every rule is enforced by the contract or the server, never by the
frontend. The frontend only explains the rules. Each row names the control in code and the test that
proves it. Test names are exact: search for them in the repo, or read them in
[TEST_REPORT.md](TEST_REPORT.md).

**Assets:** payers' tUSD8 in the escrow; merchants' right to be paid; the relayer's and keeper's gas
(tQDAY); the demo merchant's small tUSD8 float; delivery tokens and digital goods; webhook secrets.

**Trust boundaries:** the chain and the escrow (trusted code, no admin); the Aevum RPC (trusted for
data, but checked and cross-checked); our server and keeper (trusted only with gas and the demo float,
never with users' funds or keys); browsers, agents and webhook receivers (untrusted).

## Threats, controls and proofs

| # | Threat | Control (where) | Proof (test) |
| --- | --- | --- | --- |
| 1 | Forged or altered quote (amount, payer, merchant) | EIP-712 merchant signature over every quote field; exact-amount pull; optional payer binding (`HoldfastEscrow._record`, `_checkReceived`) | `test_pay_revertsAlteredAmount`, `test_pay_revertsForgedSignature`, `test_pay_revertsUnderAnotherMerchant`, `test_pay_revertsWrongPayer`, `test_pay_revertsMalformedSignature`, fuzz `testFuzz_quoteFieldsAreBound` (10,000 runs) |
| 2 | Quote replayed on a fork, another chain or another deployment | Domain separator binds chain ID and escrow address (`EIP712("Holdfast","1")`) | `test_pay_revertsOnOtherChain`, `test_pay_revertsOnOtherDeployment`, fork test `test_fork_quoteFrom44005FailsOn440050` |
| 3 | Relayer reuses a payer's signature for another order or amount | EIP-3009 nonce = `authorizationNonce(merchant, orderId)` = `keccak256(escrow, merchant, orderId)`; the escrow passes the quote's exact amount | `test_payWithAuthorization_signatureCannotPayOtherOrder`, `test_payWithAuthorization_signatureCannotChangeAmount`, fuzz `testFuzz_gaslessAmounts` |
| 4 | Signature front-run into a plain transfer | `receiveWithAuthorization`: only the `to` (the escrow) can execute it | `test_payWithAuthorization_frontRunDirectTransferImpossible`, fork test against the real tUSD8 `test_fork_frontRunIntoTransferImpossible` |
| 5 | A rollback drops a payment | Watchtower stores the signed authorization and re-submits the identical one; the server refuses `validBefore` windows shorter than p95 time-to-verified + margin (`packages/server/src/relayer.ts` check 4, `keeper/src/pass.ts`) | Chaos: "CHAOS: rollback after payment → REORGED → identical authorization re-submitted → Paid again → settled exactly once" (keeper, `anvil_rollback` through AevumSim); `test_payWithAuthorization_resubmitAfterRollback`; "authorization window too short for the watchtower" |
| 6 | Payer cancels the authorization inside a rollback window | Instant delivery only up to `instantDeliveryMax` and within the per-payer on-chain exposure cap; larger orders wait for Settled (`decide()` in `packages/server/src/delivery.ts`) | "payer cancels the authorization inside the rollback window → flagged and counted against exposure"; "delivery rule (policy matrix)" table; `test_payWithAuthorization_cancelledAuthorizationFails`; fork `test_fork_cancelAuthorizationExists`. **Residual risk:** at most the cap per payer. |
| 7 | Keeper offline or our servers gone | Anyone may settle 24 h after payment; GitHub Actions fallback keeper every 5 min (`.github/workflows/keeper-cron.yml`) | `test_settle_anyoneAfter24h`, `test_settle_strangerBefore24hReverts`, fuzz `testFuzz_strangerSettleTiming`; keeper "--once mode runs a single pass and exits 0"; "restart mid-flight: a fresh process (new engine, lost DB) finishes the work from chain" |
| 8 | Keeper key leaked | The keeper holds only tQDAY; `settle` pays only the order's merchant; worst case is an early settle to the rightful merchant. The merchant swaps keepers gaslessly. | `invariant_fundsOnlyToRightfulParties`, `invariant_noEarlySettle`, `test_settle_oldKeeperLosesAccessAfterSwap`, `test_settle_keeperBeforeHoldReverts` |
| 9 | Relayer gas drained by spam | Per-IP (10/min), per-payer (5/min) and per-merchant (60/min) limits in SQLite; global daily tx cap; `simulateContract` before every send; calls only the configured escrow; low-balance flag on `/api/health` | "per-payer rate limit", "payer without funds fails simulation (no tx sent)", "wrong escrow", "fixed window", "daily caps reset per UTC day", "already paid / in flight: never two transactions for one order" |
| 10 | Drip abuse | Only to a wallet with zero balance and nonce 0; exactly the demo price; one per IP per 10 min; 3 tUSD8 global daily cap; demo quotes only; money returns to the demo merchant on settle (`packages/server/src/drip.ts`) | "funds a brand-new burner with exactly the product price, once", "refuses a wallet that already has funds or history", "one per IP per 10 minutes", "global daily cap", "unknown product" |
| 11 | Forged or replayed webhook | HMAC-SHA256 over `timestamp.body`, 5-minute tolerance, event-ID dedupe, published verify snippet (`packages/server/src/webhooks.ts`, `/docs#webhooks`) | "round-trips", "rejects a tampered body, wrong secret, stale or future timestamp, garbage header", "rejects a replayed event id", property "any body change breaks the signature" |
| 12 | SSRF through webhook URLs | HTTPS only; DNS resolved at connect time and private, loopback, link-local, CGNAT and metadata ranges refused (also decimal/hex IP forms); no redirects; 5 s timeout; capped response | SSRF guard table tests, "refuses at connect time when DNS resolves to a private address (rebinding)", "accepts a public https URL" |
| 13 | Delivery token or goods stolen | Goods are released only to a caller who signs `deliverMessage(merchant, orderId)` as the payer, rate-limited; the agent rail needs a separate `deliverSignature` because the 3009 signature becomes public calldata | Agent "a watcher who copies the on-chain authorization cannot collect the data", "re-sending the same X-PAYMENT never pays twice", "the server refuses a payment for a different resource" |
| 14 | Prompt injection or a hostile 402 against the buying agent | zod schema; chain, asset, `payTo`, escrow and merchant pinned locally; per-call cap and total budget; merchant signature recovered; 32 KiB cap; response text is never treated as instructions (`agent/src/guard.ts`) | 15 hostile-body tests in `agent/test/agent.test.ts` ("payTo swapped to an attacker", "asset swapped", "wrong chain", "authorization pays the attacker", "price above max-per-call", "foreign EIP-712 domain", "nonce of another order", "arbitrary text to sign as deliverMessage", "tampered memo", "forged merchant signature", "huge body", …), "over the remaining budget", "merchant not on the allowlist", "non-JSON 402"; each asserts nothing was signed |
| 15 | RPC outage or wrong data | Circuit breaker; a stage never moves forward on missing, inconsistent or backwards data; `finalized` tag cross-checked against `zkevm_*`; "degraded" banner (`packages/finality`) | "RPC 503 -> degraded, held", "circuit breaker opens and fails fast", "numbers going backwards hold the last confirmed stage", "inconsistent frontier (consolidated > head) is rejected", property "with random faults, stages are monotonic unless REORGED", keeper "20% injected RPC errors never produce a wrong stage" |
| 16 | XSS or injection | React escaping; no `dangerouslySetInnerHTML` anywhere; per-request nonce CSP with `strict-dynamic`, `frame-ancestors 'none'`, HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy`; zod length limits on every input (`web/src/proxy.ts`, `next.config.ts`) | Playwright "security headers and CSP nonce"; "payment link: tampered memo is refused before signing" |
| 17 | Reentrancy or odd token behaviour | `ReentrancyGuard` + checks-effects-interactions; balance-delta check on every pull; directly sent tokens are never counted | `test_reentrancy_blockedOnSettle`, `test_reentrancy_blockedOnRefund`, `test_feeOnTransferToken_rejected`, `test_lyingToken_rejected`, `test_directTransferStaysAndIsNotCounted`, `invariant_balanceCoversUnsettled` |
| 18 | Someone with "admin" rights takes the money | There is no owner, admin, pause, upgrade, sweep or rescue function, and no proxy | `pnpm verify` check "no admin, pause, upgrade or sweep" (ABI scan + empty EIP-1967 slots), `invariant_fundsOnlyToRightfulParties`, `invariant_stateMachine` |
| 19 | Server keys leak | Keys only in the host's secret store; no `NEXT_PUBLIC_` key names; logs redact keys and signatures; each process gets only its own key (`scripts/start-prod.mjs`); gitleaks in CI; anvil's public keys refused on 44005 | "redact keys, signatures and secrets", "refuses anvil's public keys on Aevum testnet", Playwright "public config never leaks a key", CI job `gitleaks` |

## Operational rules

- Server keys never use a `NEXT_PUBLIC_` name, never get logged, and live only in the host's secret store.
  The contract was deployed with Foundry's encrypted keystore (`cast wallet import`). gitleaks scans the
  full history in CI.
- Small balances: relayer and keeper at most 2 tQDAY each; demo merchant at most 2 tUSD8.
  `pnpm bootstrap:testnet` tops up to 1 and 0.5 tQDAY and warns above the caps.
- No analytics and no personal data. Rate-limit keys are salted IP hashes (`ipHash`, "stores only salted
  hashes"). No vendor wallet SDKs (they carry telemetry); fonts are self-hosted.
- Burner keys stay in the visitor's `sessionStorage` and never reach the server.
- If the SQLite volume is lost, everything except stored authorizations rebuilds from the chain; the
  watchtower is then limited to new payments (keeper "restart mid-flight" test).
- `pnpm audit`: Next.js was raised to 16.4.6 to clear advisories fixed in 16.4.5. Remaining advisories
  are in WalletConnect's transitive dependencies, as the starter kit documents; none is reachable from
  server code.

## Residual risks (stated, not hidden)

1. **`verifiedBatch` is a claim.** The contract cannot read Aevum finality. A merchant (its own money) or
   its keeper could settle before Verified; `pnpm verify` proves after the fact whether each settle's
   paid block was covered by a verified batch.
2. **Cancel-in-window.** A payer can cancel an unexecuted authorization during a rollback window. Holdfast
   bounds the loss by `instantDeliveryMax` and the per-payer cap; larger goods wait for Settled.
3. **Centralised helpers.** The relayer and keeper are ours, but replaceable: anyone can pay with
   `approve` + `pay`, and anyone can settle after 24 h.
4. **Abelian commitment** (the PoW anchor after Verified) is not visible from L2 RPC, so Holdfast stops
   at Verified.
5. **Reorg handling** is proven on a fork with `anvil_rollback`, not observed on testnet.
6. **Single-instance SQLite** and testnet only.
