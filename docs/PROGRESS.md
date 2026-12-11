# Progress

Updated after each phase. Evidence links point at files in this repository.

| Phase | Status | What works | Evidence |
| --- | --- | --- | --- |
| 0 · Probe and measure | Done (GO) | Every `zkevm_*` method answers; `finalized` = `safe` = consolidated block; 1,000-block log limit, legacy txs and batch requests confirmed; tUSD8 has `receiveWithAuthorization` and `cancelAuthorization`. Lag p50 4,876 blocks (≈83 min), p95 5,707 (≈97 min); time to Verified p50 77 min, p95 96 min. | `evidence/phase0.json`, `evidence/lag-2026-12-09T19-50-21-977Z.json` |
| 1 · Contract | Done, deployed | `HoldfastEscrow` with 70 unit/fuzz tests (10,000 runs) and 5 invariants (256 × 100); line coverage 99.15%, branch 100%; Slither 0 high / 0 medium. Deployed to Aevum testnet at `0xc25d924544cde3541abd5119cf7dd21cf7b68da0` (block 5,350,340, commit `2cf0922`), bytecode verified; demo policy set gaslessly. | `evidence/deploy.json`, `evidence/bootstrap.json`, `docs/EVIDENCE.md` |
| 2 · Libraries | Done | `@holdfast/quotes` (TS digest = contract digest via `eth_call`), `@holdfast/finality` (CDK, finalized-tag and sim sources, reorg detection, breaker), AevumSim. | `docs/TEST_REPORT.md` |
| 3 · Keeper, relayer, APIs | Done; running against testnet | Pay → stages → settle only after verified; chaos rollback → re-submitted → settled once; two keepers never double-settle; relayer checks; drip; webhooks (HMAC, SSRF guard); SIWE. Hardened for Aevum's load-balanced RPC pool (max-of-reads nonces, retried simulations, reorgs confirmed twice by a node past the paid block). | `docs/TEST_REPORT.md`, `docs/DECISIONS.md` |
| 4 · Frontend | Done | `/`, `/try`, `/pay`, `/receipt`, `/monitor`, `/merchant`, `/agents`, `/proof`, `/docs`; 10-step tour; nonce CSP; axe clean on desktop and mobile. Both video slots on `/proof`, pitch on `/`; `pnpm record:demo` records every shot at 1920×1080. Both videos done: pitch 2:29 and technical walkthrough 2:42, voiced, captions burned in. | Playwright: 22/22 |
| 5 · Agent rail | Done | HTTP 402 `holdfast-exact` scheme; CLI refuses 15 kinds of hostile 402 before signing; budget and allowlist. | `agent/test/agent.test.ts` |
| 6 · Hardening | Done; testnet smoke run on 2026-12-10 | Local: `smoke:testnet --full` all green, `pnpm verify` passes through AevumSim. Testnet: smoke #1 failed on stale reads from the RPC pool (kept as evidence); after the fixes, smoke #2 passed policy, drip, 10 gasless payments, approve + pay, refund and agent calls. Settles wait on Aevum's verifier, which stalled at 01:42 UTC. | `evidence/smoke-*.json`, `evidence/verifier-backlog-2026-12-10.json` |
| 7 · Ship | Mostly done | README (brief order), ARCHITECTURE, VIDEO_SCRIPTS + recorder + ffmpeg recipe, SUBMISSION checklist, Dockerfile (web + keeper, split keys, root only to hand over the disk), compose, Render Blueprint, CI (gitleaks, Foundry, Slither, Vitest, Playwright, GHCR), fallback keeper cron, DECISIONS, THREAT_MODEL. Live on Render's free plan at https://holdfast-bny6.onrender.com since 2026-12-10; one payment through it verified by smoke. | `.github/workflows/`, `docs/` |

- **CI is green on `main`** (run 48649970050: contracts, typescript, e2e, gitleaks and the GHCR image all pass). Three fixes:
  - The keeper decides an order is due by chain time, since Foundry 1.10.1's anvil runs ahead of the wall clock. CI now pins Foundry to v1.10.1.
  - The fuzz test reads `vm.getBlockTimestamp()`, so it passes under coverage.
  - The GHCR tag uses a lowercase owner.
- **The paid agent endpoint `/api/agent/data/[topic]` had never been committed**, because `.gitignore`'s `data/` matched its folder. It is now committed, and the live site returns 402 on it.

- **Judge review fixes (2026-12-10, evening).**
  - The homepage pitch video plays again. It had shown "Video coming soon" because of a server/client import bug.
  - "Judges, start here" steps added to the README, along with a guarantees table, a real-versus-simulated table and an AI-assistance statement.
  - A chain-halt banner, plus `halted` in `/api/health`.
  - `pnpm evidence:sync` added the 4 live-site payments to EVIDENCE.md. `pnpm verify` passes with 68 transactions.
  - Block time quoted with dates (`pnpm block-time`).
  - Tests: 75 contracts, 156 Vitest, 23 e2e.

- **Second judge review, walked on the live site (2026-12-10, 23:00 UTC).**
  - Steps 1, 3 and 4 of "Judges, start here" are rewritten from the walk. Step 1 now includes **Collect my purchase**. Step 3 mentions the 10-minute drip limit. Step 4 says why the agent is held.
  - Held deliveries now say why they are held.
  - The demo agent was funded with 2.0 tUSD8 from the merchant (`0x3c1278bf…`, block 5,368,712), leaving the agent at 2.03 and the merchant at 2.00.
  - The live halt banner fired during a real Aevum pause at 23:14 UTC (`halted: true`, head 148 s old).

- **Third judge review fixes (2026-12-11, 00:20 UTC).**
  - `pnpm verify` works from a fresh clone. `contracts/out` is not committed, so verify now runs `forge build` once; without Foundry it skips only the bytecode check and says so. A new CI job runs it on a clean checkout with no Foundry.
  - README step 3 now gives the steps that work on the live site: discard the burner and create a new one, because each demo wallet is funded only once.
  - The merchant console no longer calls the wallet balance "Settled". It shows three numbers, each with its source: settled to you (escrow Settled events, 0 on testnet today), paid in flight (`unsettledOf`), and the wallet balance (`balanceOf`).
  - `/merchant` asks `/api/merchant/session` first, so a visitor who is not signed in triggers no 401.
  - SUBMISSION.md states the testnet status (0 settled, verifier stalled), uses the ladder names Batched / Posted to L1, and links the live site and the judge steps.
  - Tests: 75 contracts, 157 Vitest, 24 e2e.
  - Walked live at 00:40 UTC: README step 3 as written (discard, new burner, Pro dataset, drip, pay, collect). The drip arrived in 4 s and the payment was Paid 2 s later; **Collect my purchase** said it is held until Settled because 0.50 is above the 0.05 instant cap, and no API call returned 4xx. An earlier try at 00:20 stalled because Aevum produced no block from about 00:08 to 00:40; the halt banner and `/api/health` (`halted: true`) showed it.
  - Stage badges and the held-order message use the display names (Posted to L1, not VIRTUALIZED).
  - From a fresh clone of `main`, `pnpm install && pnpm verify` built the contracts and passed all 6 checks.

- **Fourth judge review (2026-12-11, 06:15 UTC), 86/100.** No automatic fails. Fixed: the README proof table now has the on-chain counts at 06:26 (21 gasless checkout payments, 28 agent 402 payments, 1 approve-and-pay, 1 refund, 2 policy updates, 0 settles); two old ladder names; the SUBMISSION checklist; and the known chain halts (00:08–00:40 and 06:08–06:26 UTC on 2026-12-11).
- **Fifth judge review (06:40 UTC).** `/proof` showed "Payments indexed: 50" from a list capped at 50 rows, so it would never have gone past 50. It now shows exact counts per state from the database (`paymentCounts`), and the table says "latest 50 of N" when it is capped. `/monitor` labels the batch "Posted to L1". Tests: 75 contracts, 158 Vitest, 24 e2e. Aevum halted again from about 06:34 UTC.
- **Sixth judge review (07:00 UTC).** `/docs` said a transaction is in a block "within a second"; it now gives both measured block times (1.0 s on 2026-12-09, 2.1 s on 2026-12-10). The receipt's "Time to verified" hint said "from measured Aevum lag (p50)" next to an estimate of about 23 h, while the measured p50 in the README is 77 min; the hint now says it is the p50 of this server's recent samples and grows while the verifier is stalled.

## Waiting on others

- **Aevum's verifier.** It stalled at 01:42 UTC on 2026-12-10 (`evidence/verifier-backlog-2026-12-10.json`). The keeper settles each payment once its batch is verified; anyone may settle 24 h after payment. The keeper must keep running after this session for settles to land (Render, or the cron fallback on `main`).
- **Render (free plan)** is live at https://holdfast-bny6.onrender.com. A free uptime monitor requests `/api/health` every 5 minutes so the service and keeper stay awake (set up 2026-12-10).
- **Videos.** Both are done (`pnpm build:videos`). Once a testnet payment reaches Settled, the pitch's simulated ladder clip is swapped for it.
