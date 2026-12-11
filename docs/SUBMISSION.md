# DoraHacks submission: Aevum Builder Challenge #1

Submissions close **2026-12-11 08:00 UTC**. Track: **Decentralized Payments**. Re-check every link from a private window after submitting.

**Live:** https://holdfast-bny6.onrender.com · **Judges:** follow "Judges, start here" at the top of the [README](../README.md#judges-start-here) (7 steps, no wallet needed).

**Testnet status: 0 payments settled so far.** Aevum's verifier has been stalled since 01:42 UTC on 2026-12-10 (verified batch 717,744), so no testnet payment has reached Verified, and Holdfast settles none before Verified. On testnet the ladder stops at Posted to L1. Verified and Settled are shown on the local simulator (`pnpm sim`), in the tests and in the technical video, and labelled as simulated there.

## Checklist

- [x] Public GitHub repo: `https://github.com/emediong-etuk/holdfast`, work merged to `main`.
- [x] Live URL: https://holdfast-bny6.onrender.com ; `/api/health` returned `ok: true` on 2026-12-10, and a payment through it is in `evidence/smoke-2026-12-10T18-02-40-478Z.json`.
- [x] Demo video: `web/public/videos/pitch.mp4` (2:29), voiced, captions burned in, playing on `/` and `/proof`. Still to do: upload it (YouTube unlisted is fine) and paste the link here.
- [x] Technical video: `web/public/videos/tech.mp4` (2:42), voiced, captions burned in. Still to do: upload it and paste the link here.
- [ ] On DoraHacks: pick track **Decentralized Payments**.
- [ ] On DoraHacks: paste the description fields (drafts below).
- [x] Contract address and transaction links as evidence of Aevum use (below and in `docs/EVIDENCE.md`: 50 payments on chain as of 2026-12-11 06:26 UTC). Paste them into the form.
- [x] GHCR image: `ghcr.io/emediong-etuk/holdfast:latest`, published by CI on `main` and pullable without login (checked 2026-12-11 06:15 UTC).
- [x] `pnpm verify` passes against testnet, from a fresh clone too, and its output is saved to `evidence/verify.json`. CI job `verify-fresh-clone` runs it on every push.
- [x] gitleaks clean; no key in the repo or its history (CI job `gitleaks` scans the full history).

## Description fields

**Name:** Holdfast

**One line:** Honest "Paid" for tUSD8 on QDay Aevum: escrowed at the first block, released only after M-of-N validators verify the batch.

**Problem.** On QDay Aevum a tUSD8 payment shows "Paid" after one block (1–2 s; 1.0 s measured on 2026-12-09, 2.1 s on 2026-12-10). QDay's own consensus docs say it can still be reorganized until M-of-N validators verify its batch. We measured that gap at about 4,900 blocks: about 83 minutes, p95 about 97 minutes, from 719 samples over 2 hours. On 2026-12-10 it grew to hours. QDay's Payment Protocol says merchants get funds only after that verification. Yet the official starter kit pays the merchant at the first block, and the explorer shows only "Success".

**Architecture.**

- **A non-custodial escrow contract.** It has no owner, admin, pause, upgrade or sweep.
- **A web app.** It signs quotes, relays gasless EIP-3009 payments and serves an HTTP 402 agent rail.
- **A keeper.** It indexes escrow events and reads finality from Aevum's `zkevm_*` RPC methods. It settles once a payment's batch is verified, and a watchtower re-submits the payer's original signed authorization if a rollback drops a payment.
- **A finality library** (`@holdfast/finality`) that anyone can use.

**Core workflows.**

1. **No-wallet checkout.** A browser burner gets a small tUSD8 drip and signs once; the relayer pays gas; the payment is Paid in escrow in one block (1–2 s).
2. **Policy-driven delivery.** Small items within the merchant's on-chain cap deliver at Paid. Larger ones deliver at Settled.
3. **The finality ladder.** Paid → Batched → Posted to L1 → Verified → Settled, with the RPC call and result behind every reached stage.
4. **The merchant console.** Three balances, each with its source: settled to you (escrow Settled events), paid and in flight (`unsettledOf`), and the wallet balance (`balanceOf`). Also a gasless policy editor, payment links and signed webhooks.
5. **Agent payments over HTTP 402** (`holdfast-exact` scheme), under the same delivery rules.
6. **Public audit.** `pnpm verify` checks the contract and every settle against Aevum, with no keys.

**Technologies:**

- Solidity 0.8.24 (Shanghai) and Foundry: fuzz and invariant tests, Slither.
- tUSD8 EIP-3009, and EIP-712 quotes.
- TypeScript and viem.
- Next.js 16, Tailwind 4, wagmi and RainbowKit.
- SQLite, Vitest and Playwright.
- Docker on Render, and GitHub Actions with gitleaks.
- Aevum `zkevm_*` JSON-RPC.

## Evidence of Aevum use

- **Escrow:** [`0xc25d924544cde3541abd5119cf7dd21cf7b68da0`](https://explorer-test.qday.info/address/0xc25d924544cde3541abd5119cf7dd21cf7b68da0)
- **Deploy:** [`0x5a89517a…`](https://explorer-test.qday.info/tx/0x5a89517a3a454cf4a0207be1d000bebedccb910b770d06ee37f0ee2fd5232c71), block 5,350,340.
- **Gasless policy update:** [`0x21a1e807…`](https://explorer-test.qday.info/tx/0x21a1e807384741dfda92f6a526f1d28c04a7e52ea47fd0e2b87871310160c1a0)
- **Gasless payment:** [`0xd3855ca5…`](https://explorer-test.qday.info/tx/0xd3855ca5de8f714431061a33be1b4825a1f31fa716884bf9287d83be14636974)
- Every other transaction, settles included as they land, is in [`docs/EVIDENCE.md`](EVIDENCE.md).
