# Progress

Updated after each phase. Evidence links point at files in this repository.

| Phase | Status | What works | Evidence |
| --- | --- | --- | --- |
| 0 · Probe and measure | Done (GO) | Every `zkevm_*` method answers; `finalized` = `safe` = consolidated block; 1,000-block log limit, legacy txs and batch requests confirmed; tUSD8 has `receiveWithAuthorization` and `cancelAuthorization`. Lag p50 4,876 blocks (≈82 min), p95 5,707 (≈97 min); time to Verified p50 77 min, p95 96 min. | `evidence/phase0.json`, `evidence/lag-2026-12-09T19-50-21-977Z.json` |
| 1 · Contract | Code and tests done; **deploy blocked on funds** | `HoldfastEscrow` with 70 unit/fuzz tests (10,000 runs) and 5 invariants (256 × 100); line coverage 99.15%, branch 100%; Slither 0 high / 0 medium; fork tests on the real tUSD8. `pnpm deploy:aevum` is ready (encrypted keystore, bytecode check). | `docs/TEST_REPORT.md` |
| 2 · Libraries | Done | `@holdfast/quotes` (TS digest = contract digest via `eth_call`), `@holdfast/finality` (CDK, finalized-tag and sim sources, reorg detection, breaker), AevumSim. | `docs/TEST_REPORT.md` |
| 3 · Keeper, relayer, APIs | Done locally; testnet run waits for deploy | Pay → stages → settle only after verified; chaos rollback → re-submitted → settled once; two keepers never double-settle; relayer checks; drip; webhooks (HMAC, SSRF guard); SIWE. | `docs/TEST_REPORT.md` |
| 4 · Frontend | Done | `/`, `/try`, `/pay`, `/receipt`, `/monitor`, `/merchant`, `/agents`, `/proof`, `/docs`; 10-step tour; nonce CSP; axe clean on desktop and mobile. Video files not recorded yet (slots fall back). | Playwright: 22/22 |
| 5 · Agent rail | Done | HTTP 402 `holdfast-exact` scheme; CLI refuses 15 kinds of hostile 402 before signing; budget and allowlist. | `agent/test/agent.test.ts` |
| 6 · Hardening | Done locally | `pnpm smoke:testnet --full` passes against the local stack (10 gasless payments, approve + pay, refund, gasless policy, 20 agent calls, all settled after Verified); `pnpm verify` passes through the AevumSim; `pnpm test:report` all green. | `scripts/smoke-testnet.ts`, `scripts/verify.ts` |
| 7 · Ship | In progress | Dockerfile (web + keeper, split keys), compose, Railway config, CI (gitleaks, Foundry, Slither, Vitest, Playwright, GHCR), fallback keeper cron, DECISIONS, THREAT_MODEL. | `.github/workflows/` |

## Blocked

- **Testnet funds.** The deployer/merchant `0x6E7B23F446965d195583811Ae56045bcCf876FEa` holds 0 tQDAY and 0 tUSD8.
  It needs about 3 tQDAY (deploy gas, plus 1 to the relayer and 0.5 to the keeper) and about 1 tUSD8 (agent float, drip
  and smoke payments; it all comes back to the merchant on settle). Then:
  `pnpm deploy:aevum` → `pnpm bootstrap:testnet` → run the app → `pnpm smoke:testnet --url … --full` → `pnpm verify`.
- **Railway** needs the owner's account (service from this repo's Dockerfile, a volume at `/data`, the variables from `.env.example`).
