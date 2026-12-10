# Holdfast

**Honest "Paid" for tUSD8 on QDay Aevum.** A payment lands in a non-custodial escrow in the first block (**Paid**, about 1 s). The escrow releases it to the merchant (**Settled**) only after QDay's M-of-N validators verify the batch that holds it. Merchants and AI-agent sellers publish a delivery policy on-chain: small amounts can deliver instantly within an exposure cap, and everything else delivers at Settled.

> On QDay Aevum a tUSD8 payment shows "Paid" after one block of about 1.0 second. QDay's own consensus docs say it can still be reorganized until M-of-N validators verify its batch. We measured that gap at **about 4,900 blocks: about 83 minutes, p95 about 97 minutes** ([evidence/lag-2026-12-09T19-50-21-977Z.json](evidence/lag-2026-12-09T19-50-21-977Z.json): 719 samples over 120 min). QDay's Payment Protocol says merchants get funds only after that verification. Yet the official starter kit sends tUSD8 straight to the merchant in the first block, and the explorer shows only "Success".

![The finality ladder: a no-wallet purchase climbs Paid → Batched → Posted → Verified → Settled](docs/media/ladder.gif)

*The ladder, recorded on the local stack (`pnpm dev:all`), where AevumSim compresses Aevum's ~83-minute verification into seconds. On testnet the same receipt climbs at Aevum's pace. Record it again with `pnpm record:demo --shots ladder`.*

Built for QDay **Aevum Builder Challenge #1**, track **Decentralized Payments**.

---

## 1. Live site, videos and tour

| | |
| --- | --- |
| Live site | **[holdfast-bny6.onrender.com](https://holdfast-bny6.onrender.com)** · [health](https://holdfast-bny6.onrender.com/api/health) · [proof](https://holdfast-bny6.onrender.com/proof). Render free plan: the first visit after 15 idle minutes can take about a minute to wake |
| Pitch video (2:29) | [`web/public/videos/pitch.mp4`](web/public/videos/pitch.mp4), also on `/` and `/proof`, with captions · narration and shot list: [docs/VIDEO_SCRIPTS.md](docs/VIDEO_SCRIPTS.md). The full ladder to Settled is shown on the local simulated chain, labelled on screen, because Aevum's verifier was stalled on recording day |
| Technical walkthrough (2:42) | [`web/public/videos/tech.mp4`](web/public/videos/tech.mp4), also on `/proof`: architecture, the contract, the finality rule, the chaos test, a real payment on the explorer, `pnpm verify`, tests and limits. Both videos have a voiceover and burned-in captions |
| Take the tour | Open the site and press **Tour** in the header: 10 steps across the pages, and it resumes after each navigation |
| Escrow on Aevum testnet | [`0xc25d924544cde3541abd5119cf7dd21cf7b68da0`](https://explorer-test.qday.info/address/0xc25d924544cde3541abd5119cf7dd21cf7b68da0) |
| Every transaction we sent | [docs/EVIDENCE.md](docs/EVIDENCE.md) |

## 2. Why this only makes sense on Aevum

- **Aevum has two kinds of "done".** QDay's [Consensus & Settlement](https://github.com/qday-io/qday-wiki/blob/main/knowledge/technical/05-protocol/02-consensus-settlement/index.md) docs say a transaction gets soft confirmation when it is included, and that "reorganizations can occur until a batch is finalized" by M-of-N validators. Holdfast reads that boundary from Aevum's own `zkevm_*` RPC methods and keeps funds escrowed until it passes.
- **QDay specified this flow but has not shipped it.** The [Payment Protocol](https://github.com/qday-io/qday-wiki/blob/main/knowledge/technical/05-protocol/07-payment-protocol/index.md) design gates settlement on L2 batch finality and names the states Created → Pending → Paid → Settled → Expired / Cancelled. Holdfast implements it today with the same state names.
- **tUSD8 supports gasless payment.** It implements EIP-3009 `receiveWithAuthorization`, so a buyer with no tQDAY signs once and our relayer pays the gas. The kit FAQ says there is no ERC-4337 bundler for this challenge, so [Payment Development](https://github.com/qday-io/qday-wiki/blob/main/knowledge/technical/04-developer-guide/10-payment-development/index.md) EIP-3009 is the gasless route.

## 3. How it works

```mermaid
flowchart LR
  buyer[Buyer: burner or wallet] -- EIP-3009 signature --> web
  agent[Agent CLI] -- 402 / X-PAYMENT --> web
  merchant[Merchant] -- signed quote + policy --> web
  web[Web app: quotes, relayer, 402 rail, delivery] -- payWithAuthorization --> escrow[(HoldfastEscrow)]
  keeper[Keeper: indexer, settler, watchtower, webhooks] -- settleMany verifiedBatch --> escrow
  keeper -- zkevm_* finality --> rpc[Aevum RPC 44005]
  web -- reads --> rpc
  keeper -- signed webhooks --> merchant
  web --- db[(SQLite)]
  keeper --- db
```

```mermaid
stateDiagram-v2
  [*] --> Created: merchant signs quote (off-chain)
  Created --> Cancelled: cancelQuote
  Created --> Expired: validUntil passes
  Created --> Paid: pay / payWithAuthorization (funds in escrow)
  Paid --> Settled: settle by policy keeper or merchant after batch Verified,\nor by anyone 24 h after payment
  Paid --> Refunded: merchant refunds before settle
  Settled --> [*]
  Refunded --> [*]
```

Off-chain, Holdfast tracks a payment through a ladder: **Paid → In batch → Virtualized → Verified → Settled**. It never shows a stage before the RPC proves it, and it never rounds a stage up.

**Gasless pay**

```mermaid
sequenceDiagram
  participant B as Buyer (browser burner or wallet)
  participant W as Web / relayer
  participant E as HoldfastEscrow
  participant T as tUSD8
  B->>W: GET quote (merchant-signed EIP-712)
  B->>B: sign receiveWithAuthorization(to=escrow, value=amount, nonce=keccak(escrow, merchant, orderId))
  B->>W: POST /api/relay/pay {quote, auth}
  W->>W: checks: chain, quote sig, exact amount, window, cap, eth_call
  W->>E: payWithAuthorization (legacy tx, relayer pays gas)
  E->>T: receiveWithAuthorization
  E-->>W: Paid(merchant, orderId, payer, amount, releaseAfter)
  W-->>B: tx hash → /receipt shows the ladder
```

**Settle**

```mermaid
sequenceDiagram
  participant K as Keeper
  participant R as Aevum RPC
  participant E as HoldfastEscrow
  loop every 5 s
    K->>R: eth_getLogs (≤1,000 blocks) Paid/Settled/Refunded
    K->>R: zkevm_batchNumberByBlockNumber, zkevm_verifiedBatchNumber,<br/>zkevm_isBlockConsolidated, zkevm_consolidatedBlockNumber
    K->>K: stage ≥ policy.settleStage and now ≥ releaseAfter?
    K->>E: settleMany(merchant, orderIds, verifiedBatch)
    E-->>K: Settled(…, verifiedBatch) and tUSD8 released to the merchant
  end
```

**Rollback re-submission (watchtower)**

```mermaid
sequenceDiagram
  participant K as Keeper watchtower
  participant R as Aevum RPC
  participant E as HoldfastEscrow
  K->>R: receipt for the Paid tx?
  R-->>K: missing, or the block at that height was replaced (confirmed twice, head past the paid block)
  K->>K: stage = REORGED (a lagging node only holds the stage)
  K->>E: payWithAuthorization with the payer's original signed authorization
  Note over E: same per-order nonce, so it can land at most once
  E-->>K: Paid again → ladder restarts → settled exactly once
```

**Agent 402 flow**

```mermaid
sequenceDiagram
  participant A as Agent CLI
  participant S as Seller API (/api/agent/data/:topic)
  participant E as HoldfastEscrow
  A->>S: GET
  S-->>A: 402 {scheme: holdfast-exact, network: aevum-testnet, quote, policy}
  A->>A: check pins (chain, token, escrow) and budget; sign EIP-3009
  A->>S: GET with X-PAYMENT
  S->>E: payWithAuthorization
  alt amount ≤ instantDeliveryMax and payer under the cap
    S-->>A: 200 data (served at Paid) + deliverSignature
  else
    S-->>A: 202 held until Settled → poll → 200 after Verified + settle
  end
```

More detail is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## 4. Try it in 5 minutes

**a. No setup.** Open the live site and click **Try a payment, no wallet**. Your browser makes a burner key and keeps it in `sessionStorage`; it never reaches our server. The demo merchant drips 0.01–0.50 tUSD8 to it, and you buy a chain-pulse report (instant delivery) or the pro dataset (delivered at Settled).

**b. Check our deployment against testnet, with no keys:**

```bash
git clone --recurse-submodules https://github.com/emediong-etuk/holdfast && cd holdfast
```

```bash
pnpm install && pnpm verify && pnpm verify:bytecode
```

`pnpm verify` checks:

- The escrow has bytecode and no admin surface: there is no owner, pause, upgrade or sweep in the ABI, and the EIP-1967 slots are empty.
- The token is tUSD8.
- Funds are conserved: ΣPaid − ΣSettled − ΣRefunded = `totalUnsettled` ≤ the escrow's balance.
- Every Settled event released funds only after its block was verified, or under the 24-hour rule.
- Every transaction in docs/EVIDENCE.md succeeded.

`pnpm verify:bytecode` recompiles the contract and compares its runtime bytecode with `eth_getCode`.

**c. Run the whole system locally:**

```bash
make install
```

```bash
pnpm dev:all
```

`pnpm dev:all` starts anvil (Shanghai) with a deployed escrow and a mock tUSD8, plus AevumSim (a fake `zkevm_*` finality RPC), the keeper and the web app at http://localhost:3000. Foundry and Node 22 with pnpm are required.

## 5. Contracts

| | Address | Notes |
| --- | --- | --- |
| HoldfastEscrow | [`0xc25d924544cde3541abd5119cf7dd21cf7b68da0`](https://explorer-test.qday.info/address/0xc25d924544cde3541abd5119cf7dd21cf7b68da0) | [deploy tx `0x5a89517a…`](https://explorer-test.qday.info/tx/0x5a89517a3a454cf4a0207be1d000bebedccb910b770d06ee37f0ee2fd5232c71), block [5,350,340](https://explorer-test.qday.info/block/5350340), gas 2,308,543 |
| tUSD8 | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) | Canonical testnet token: 6 decimals, EIP-3009 |
| Source | [`contracts/src/HoldfastEscrow.sol`](contracts/src/HoldfastEscrow.sol) at commit [`2cf0922`](https://github.com/emediong-etuk/holdfast/tree/2cf0922) | solc 0.8.24, `evm_version = shanghai`, [evidence/deploy.json](evidence/deploy.json) |

The Aevum explorer's source verification is down. Instead, `pnpm verify:bytecode` recompiles at the pinned settings and compares the runtime bytecode (metadata stripped) with `eth_getCode`.

The escrow has **no owner, admin, pause, upgrade or sweep function**. Funds leave it in only two ways:

- **Settle**, to the merchant. The merchant's policy keeper or the merchant may settle once the payment's own hold has passed, and anyone may settle 24 hours after payment.
- **Refund**, by the merchant, back to the payer.

## 6. Proof of deployment

Every transaction is listed with its explorer link in [docs/EVIDENCE.md](docs/EVIDENCE.md), and the raw runs are in [`evidence/`](evidence). Testnet smoke runs are in `evidence/smoke-*.json`.

| Type | Count | Example |
| --- | --- | --- |
| Gasless payments (`payWithAuthorization`) | 14 | [`0xd3855ca5…`](https://explorer-test.qday.info/tx/0xd3855ca5de8f714431061a33be1b4825a1f31fa716884bf9287d83be14636974) |
| Agent calls paid over the 402 rail (gasless) | 25 | [`0xa895c339…`](https://explorer-test.qday.info/tx/0xa895c3390f9a4bcfd1379481cbe3800e9142ac0a470565d9c08122a950cd21cd) |
| Approve + `pay` (payer's own gas) | 1 | [`0x01cda33a…`](https://explorer-test.qday.info/tx/0x01cda33a3a13e029d74f3324bf36e0842597b77d817659fa0214161f0ff4c1e3) |
| Refund by the merchant | 1 | [`0x97687d0b…`](https://explorer-test.qday.info/tx/0x97687d0b396591f44c977d2ac97a800a9e615fbec6472359180985121a47e3ca) |
| Policy updates (`setPolicyWithSig`, gasless) | 2 | [`0x21a1e807…`](https://explorer-test.qday.info/tx/0x21a1e807384741dfda92f6a526f1d28c04a7e52ea47fd0e2b87871310160c1a0) |
| Settles (`settleMany`, carrying `verifiedBatch`) | 0 so far | Waiting on Aevum's verifier (below). The keeper settles each batch as it is verified, and they will appear in EVIDENCE.md |

`pnpm verify` against testnet passes every check: [evidence/verify.json](evidence/verify.json).

**Measured finality on Aevum testnet**

| Measure | p50 | p95 | Source |
| --- | --- | --- | --- |
| Head − verified lag | 4,876 blocks (≈ 83 min) | 5,707 blocks (≈ 97 min) | [lag sampler, 719 samples / 120 min](evidence/lag-2026-12-09T19-50-21-977Z.json) |
| Time to Verified | 77 min (n = 261) | 96 min | same file |
| Time to Virtualized | 31 min (n = 533) | 34 min | same file |
| Block time | 1.015 s | | [evidence/phase0.json](evidence/phase0.json) |

On 2026-12-10 Aevum's verifier stalled. At 12:42 UTC the verified frontier was still block 5,327,961 from 01:42 UTC: 23,016 blocks (11 hours) and 3,053 batches behind ([evidence/verifier-backlog-2026-12-10.json](evidence/verifier-backlog-2026-12-10.json)). Holdfast showed that day's payments as Paid / In batch and held them, which is the point. Settles from that backlog appear in EVIDENCE.md once the batches are verified.

## 7. How deeply it uses Aevum

| Aevum feature | Where | How |
| --- | --- | --- |
| `zkevm_batchNumber`, `zkevm_virtualBatchNumber`, `zkevm_verifiedBatchNumber`, `zkevm_consolidatedBlockNumber` (one batched call) | [`packages/finality/src/sources.ts`](packages/finality/src/sources.ts) | The chain-wide frontier for each stage |
| `zkevm_batchNumberByBlockNumber`, `zkevm_isBlockVirtualized`, `zkevm_isBlockConsolidated` | same | Per-payment stage. Verified requires `isBlockConsolidated(b)` **and** `b ≤ consolidatedBlockNumber` **and** `batch(b) ≤ verifiedBatch` |
| `finalized` / `safe` tags | `FinalizedTagSource` in the same file | Fallback finality source. Phase 0 found `finalized` = `zkevm_consolidatedBlockNumber` ([phase0.json](evidence/phase0.json)) |
| EIP-3009 `receiveWithAuthorization` on tUSD8 | [`HoldfastEscrow.payWithAuthorization`](contracts/src/HoldfastEscrow.sol), [`packages/aevum/src/eip3009.ts`](packages/aevum/src/eip3009.ts) | Gasless pay. The nonce is `keccak256(escrow, merchant, orderId)`, so one order is paid at most once, even on re-submission |
| `eth_getLogs` 1,000-block limit | [`packages/aevum/src/logs.ts`](packages/aevum/src/logs.ts), [`packages/server/src/indexer.ts`](packages/server/src/indexer.ts) | Chunked scans from the stored deploy block |
| Legacy (type 0) transactions | relayer, keeper, drip, scripts | `type: "legacy"` everywhere |
| Shanghai EVM | `contracts/foundry.toml`, `tools/check-shanghai.mjs` in CI | No `MCOPY`, `TSTORE` or `TLOAD` |
| A load-balanced public RPC whose nodes sit at different heights | [`packages/server/src/sender.ts`](packages/server/src/sender.ts), [`packages/finality/src/engine.ts`](packages/finality/src/engine.ts) | Nonces take the max of several reads and retry when stale. Simulations retry. A missing receipt counts as a reorg only after two observations with the head past the paid block ([DECISIONS.md](docs/DECISIONS.md)) |

Read the finality of any transaction:

```bash
curl -s https://<host>/api/tx/0xd3855ca5de8f714431061a33be1b4825a1f31fa716884bf9287d83be14636974/finality
```

Use the finality library in your own app:

```ts
import { RpcClient, CdkRpcSource, FinalityEngine } from "@holdfast/finality";
const rpc = new RpcClient({ url: "https://rpc-test.qday.info" });
const engine = new FinalityEngine({ source: new CdkRpcSource(rpc), rpc });
const f = await engine.getFinality(txHash); // f.stage, f.batch, f.verifiedBatch, f.evidence (every RPC call and result)
```

## 8. Safety and trust model

The full analysis is in [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md): 19 threats, each mapped to a test.

- **No custody.** The escrow has no admin surface, and `pnpm verify` checks this on chain. Server keys can relay, settle and drip, but they cannot take escrowed funds.
- **No user keys.** Demo burner keys live in the visitor's `sessionStorage`. Server keys are never in a `NEXT_PUBLIC_` variable, never logged, and live only in the host's secret store. The deployer uses Foundry's encrypted keystore. CI runs gitleaks.
- **Small balances.** The relayer and keeper hold at most 2 tQDAY each, and the demo merchant at most 2 tUSD8. On chain 44005 the server refuses anvil's public keys.
- **No analytics or personal data.** Rate limits key on salted IP hashes.

**Residual risks:**

- `verifiedBatch` is the settler's claim, audited off-chain by `pnpm verify`.
- A payer can cancel an unused 3009 authorization in the gap before relay. The exposure is bounded by the per-payer cap.
- The relayer and keeper are centralized, but replaceable: anyone can relay, and anyone can settle after 24 hours.

## 9. Testing

Full numbers are in [docs/TEST_REPORT.md](docs/TEST_REPORT.md), generated by `pnpm test:report`.

| Layer | Result |
| --- | --- |
| Contracts (Foundry: unit, 5 fuzz × 10,000 runs, 5 invariants × 256 × 100) | 75 passed, 0 failed |
| Coverage, `HoldfastEscrow.sol` | lines 99.15 %, branches 100 %, functions 100 % |
| Slither | 0 high, 0 medium (lows triaged in [slither-triage.json](docs/slither-triage.json)) |
| TypeScript (Vitest): finality engine, keeper chaos test (rollback → re-submitted → settled once), relayer, 402 rail | 153 passed |
| End to end (Playwright on the local stack, including mobile 390×844, reduced motion and axe) | 22 passed |
| Testnet smoke | `evidence/smoke-*.json` |

## 10. Environment variables

The full list with comments is in [`.env.example`](.env.example).

| Name | Secret | Purpose |
| --- | --- | --- |
| `AEVUM_RPC_URL`, `CHAIN_ID`, `TUSD8_ADDRESS`, `EXPLORER_URL` | no | Chain (defaults: Aevum testnet) |
| `ESCROW_ADDRESS`, `ESCROW_DEPLOY_BLOCK` | no | Deployment, from `evidence/deploy.json` |
| `PUBLIC_BASE_URL` | no | Receipt links in webhooks and 402 responses |
| `FINALITY_SOURCE` | no | `auto`, `cdk`, `finalized-tag` or `sim` |
| `RELAYER_PRIVATE_KEY` | **yes** | Web process: pays gas for gasless payments |
| `KEEPER_PRIVATE_KEY` | **yes** | Keeper process only: settles and re-submits |
| `KEEPER_ADDRESS` | no | The keeper's public address, shown by the web process |
| `DEMO_MERCHANT_PRIVATE_KEY` | **yes** | Web process: signs demo quotes and funds burners |
| `AGENT_PRIVATE_KEY` | **yes** | Web process: the demo agent on `/agents` |
| `WEBHOOK_SIGNING_SALT` | **yes** | HMAC salt for IP hashes, sessions and delivery tokens |
| `DATA_DIR` | no | SQLite location (a volume in production) |
| `TRUSTED_IP_HEADER` | no | The header carrying the real client IP |
| `DRIP_DAILY_CAP`, `RELAYER_DAILY_TX_LIMIT`, `KEEPER_POLL_MS`, `MAX_AUTH_WINDOW_SEC`, `AUTH_WINDOW_MARGIN_SEC`, `LOG_LEVEL` | no | Operations |
| `NEXT_PUBLIC_AEVUM_RPC_URL`, `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | no | Browser |

## 11. Honest limitations

- **The contract cannot see finality.** Aevum's EVM has no precompile for batch state, so `verifiedBatch` in `settle` is a claim recorded in the event and audited off-chain by `pnpm verify`. Holdfast limits the damage a bad keeper can do: it can release funds only to the rightful merchant, and only after the merchant's own hold.
- **Holdfast stops at Verified.** The final commitment of the state root to Abelian's PoW chain is not visible from the L2 RPC.
- **Reorg handling is proven on a fork, not observed on testnet.** The chaos test rolls anvil back and shows re-submission settling exactly once. We have not seen a real Aevum reorg.
- **Cancel-in-window.** A payer can cancel a 3009 authorization before it is relayed, and instant delivery happens at Paid. Both risks are bounded by `instantDeliveryMax` and `maxUnsettledPerPayer`.
- **The relayer and keeper are centralized, but replaceable.** Anyone can submit `payWithAuthorization`, and anyone can settle 24 hours after payment.
- **Testnet only.** It runs as a single instance with SQLite. On Render's free plan the database resets on restart and is rebuilt from chain, and the watchtower only covers payments relayed since the last restart.
- **The verifier backlog is not ours to control.** When Aevum's verified batch falls hours behind, as it did on 2026-12-10, large payments wait that long for Settled. Holdfast shows the wait honestly.
- **QDay's x402 facilitator** publishes no endpoint or contract address yet ([phase0.json](evidence/phase0.json)). Holdfast's 402 rail settles through its own escrow on Aevum.

## 12. Business model and roadmap

- **Hosted Holdfast** for merchants and agent sellers: a keeper, signed webhooks and a dashboard. A free tier, then a fee on settled volume.
- **Q1 2027:** USD8 on mainnet.
- Adopt the QDay SDK when it ships, and track Abelian commitments as a sixth stage.
- ERC-8004 identity for keepers.
- ERC-4337 session keys once a bundler is supported.
- ML-DSA-65-signed receipts in QDay's Phase 2.

## Deployment

The app ships as one Docker image, with the web app and the keeper under a small supervisor: [`Dockerfile`](Dockerfile). It starts as root only to hand the data disk to an unprivileged user, then drops privileges ([`scripts/entrypoint.sh`](scripts/entrypoint.sh)). CI publishes the image to GHCR as `ghcr.io/emediong-etuk/holdfast` on `main`.

**On Render's free plan**, using the [`render.yaml`](render.yaml) Blueprint:

1. In the Render dashboard, choose **New → Blueprint**, connect this GitHub repo and pick the branch.
2. Render reads `render.yaml`. It defines one free Docker web service in Frankfurt, the health check `/api/health`, and every public variable. It generates `WEBHOOK_SIGNING_SALT` itself.
3. Render asks for the four secrets: `RELAYER_PRIVATE_KEY`, `KEEPER_PRIVATE_KEY`, `DEMO_MERCHANT_PRIVATE_KEY` and `AGENT_PRIVATE_KEY`. They live only in Render's secret store.
4. After the first deploy, open `https://<service>.onrender.com/api/health`. Check that `ok` is `true` and that `clientIp.trustedHeaderPresent` is `true`.
5. **Keep it awake.** Free services sleep after about 15 minutes without visitors, which pauses the keeper. Point a free uptime monitor at `https://<service>.onrender.com/api/health` every 5 minutes; [UptimeRobot](https://uptimerobot.com) and [cron-job.org](https://cron-job.org) both work. Render's 750 free instance hours a month cover one service running all month.

What the free plan changes:

- **There is no persistent disk.** SQLite lives in the container and resets on every restart or deploy. Nothing on chain is lost: the keeper rebuilds the payment index from the escrow's events on its first pass (about 30 s, measured).
- **What does reset:** the `/monitor` lag history, rate-limit counters, merchant webhook settings and the watchtower's copies of signed authorizations. The watchtower can only re-submit a rolled-back payment it relayed since the last restart.
- **Memory:** the web app and keeper together use about 230 MB of the 512 MB, measured with both running under a 512 MB cap.

On a paid plan, add a disk at `/data` (see the comment in `render.yaml`). The image already hands the disk to its unprivileged user. `PUBLIC_BASE_URL` defaults to Render's `RENDER_EXTERNAL_URL`; set it only for a custom domain.

As a fallback, [`keeper-cron.yml`](.github/workflows/keeper-cron.yml) runs `pnpm keeper:once` every 5 minutes when the repository variable `KEEPER_CRON_ENABLED` is `true`. GitHub may delay scheduled runs, so it is only a fallback.

## 13. Credits and licenses

- Based on **Aevum Starter Kit (MIT, PQA Labs)**. Its README is kept at [docs/STARTER_KIT.md](docs/STARTER_KIT.md), with [`LICENSE`](LICENSE) and [`NOTICE.md`](NOTICE.md).
- Uses Foundry, OpenZeppelin Contracts (MIT), viem, wagmi, RainbowKit, Next.js and Tailwind.
- Holdfast is MIT licensed.

Design decisions are in [docs/DECISIONS.md](docs/DECISIONS.md) and the build log in [docs/PROGRESS.md](docs/PROGRESS.md).
