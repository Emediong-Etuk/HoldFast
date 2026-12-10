# Architecture

The diagrams (flowchart, state machine, and sequences for pay, settle, re-submission and 402) are in the [README](../README.md#3-how-it-works). This page describes the parts and the rules they follow.

## Parts

| Part | Path | Runs as | Holds which key |
| --- | --- | --- | --- |
| `HoldfastEscrow` | `contracts/src/HoldfastEscrow.sol` | Aevum testnet contract | none: no owner, admin, pause, upgrade or sweep |
| `@aevum-kit/aevum` | `packages/aevum` | library | — (chain config, ABIs, chunked logs, EIP-3009 helpers, refusal of anvil keys) |
| `@holdfast/quotes` | `packages/quotes` | library | — (EIP-712 quotes `Holdfast`/`1`, per-order 3009 nonce, x402-like `holdfast-exact` scheme) |
| `@holdfast/finality` | `packages/finality` | library | — (RPC client with breaker, `CdkRpcSource`, `FinalizedTagSource`, `SimSource`, `FinalityEngine`, lag sampler) |
| `@holdfast/server` | `packages/server` | library used by web and keeper | — |
| Web | `web/` (Next.js 16, standalone) | process 1 | relayer, demo merchant, demo agent |
| Keeper | `keeper/` | process 2 (or `pnpm keeper:once` from cron) | keeper only |
| Agent CLI | `agent/` | the buyer agent's machine | the agent's own key |
| AevumSim | `sim/` | tests and `pnpm dev:all` only | — (serves fake `zkevm_*` over an anvil chain) |

`scripts/start-prod.mjs` starts processes 1 and 2 in one container. Each child gets only its own key. If either exits, both stop and the platform restarts the container.

## Finality rules (`packages/finality/src/engine.ts`)

- **Stages.** `PENDING → PAID → BATCHED → VIRTUALIZED → VERIFIED → SETTLED`, plus the side states `REORGED` and `DROPPED`.
- **Data must positively confirm a stage.** Missing, failing or inconsistent RPC answers hold the last confirmed stage and set `degraded`. A stage is never rounded up.
- **Verified** requires all three:
  - `zkevm_isBlockConsolidated(block)`,
  - `block ≤ zkevm_consolidatedBlockNumber`,
  - `zkevm_batchNumberByBlockNumber(block) ≤ zkevm_verifiedBatchNumber`.
- **Reorg.** REORGED means the receipt is gone, or the block at the first-seen height has a different hash. It must be seen on two consecutive checks, by a node whose head has reached the paid block. Aevum's public RPC is a load-balanced pool of nodes at different heights, so a node that is merely behind only holds the stage.
- **Evidence.** Every answer carries the exact RPC calls and results, so anyone can replay it.

## Indexer rule (`packages/server/src/indexer.ts`)

Only logs at or below the verified (consolidated) block are trusted. The checkpoint sits there, and on every pass everything above it is re-read with chunked `eth_getLogs` (at most 1,000 blocks per call). A rolled-back `Paid`, `Settled` or `Refunded` event simply disappears.

## Keeper pass (`keeper/src/pass.ts`)

1. Index escrow events.
2. Advance payment stages, and queue a signed webhook for each change.
3. **Settle.** This covers every Paid order whose merchant's policy names our keeper, once its stage reaches `policy.settleStage` (3 = Verified) and `now ≥ releaseAfter`. Orders are grouped per merchant into `settleMany(merchant, orderIds, verifiedBatch)`, re-read on chain, simulated, then sent as a legacy transaction.
4. **Watchtower.** For relayed payments that went REORGED or DROPPED, it re-submits the payer's identical signed authorization, while the order is unpaid and `validBefore` has not passed. The per-order nonce `keccak256(escrow, merchant, orderId)` means the payment lands at most once.
5. Deliver due webhooks (HMAC-signed, retried with backoff for 24 h, with SSRF guards).
6. Heartbeat: last pass time and the keeper's tQDAY balance.

## Delivery rule (`packages/server/src/delivery.ts`)

The payer proves it is the payer with an EIP-191 signature. The policy and the payment are read from chain.

- **At Paid**, when `amount ≤ instantDeliveryMax` and the payer's unsettled total, plus any known losses, is at most `maxUnsettledPerPayer`.
- **Otherwise only at Settled**, and the answer carries the current stage and an ETA from measured lag.

## Relayer checks (`packages/server/src/relayer.ts`)

Before it pays gas, the relayer checks:

- the chain ID;
- the quote's merchant signature;
- that the authorization pays the escrow exactly `amount`, with the per-order nonce;
- that the validity window covers the measured p95 time-to-verified plus a margin, and is at most 24 h;
- the payer's cap;
- a fresh `eth_call` simulation (retried, because the RPC pool can serve stale state).

It then sends a legacy transaction with the max-of-reads pending nonce, retrying on stale-nonce errors, and stores the full authorization for the watchtower.

## Data

There is one SQLite file in `DATA_DIR`. It holds the orders index, the finality samples, salted-hash rate limits, the webhook queue and the keeper heartbeat. It contains no personal data and no keys.
