# Decisions

Every non-obvious choice, why it was made, and what it costs. Newest last within each section.

## Phase 0 and ground truth

| Decision | Why | Cost / note |
| --- | --- | --- |
| **Gate: GO.** `zkevm_*` is served and the verified frontier lags thousands of blocks behind the head. | `evidence/phase0.json`: every `zkevm_*` method answers; `safe` = `finalized` = `zkevm_consolidatedBlockNumber`, 4,096 blocks behind `latest` at probe time. | — |
| **Lag sampler runs 150 min**, not 30. | The lag is about 80–95 min, so a 30-minute window cannot time even one block from head to Verified. | Phase 0 took longer than its 45-minute budget. |
| **Verified = `zkevm_isBlockConsolidated(b)` AND `b ≤ zkevm_consolidatedBlockNumber` AND (when served) `b ≤ finalized`.** | Never claim more than every signal agrees on (Non-negotiable 5). | One extra batched call per check. |
| **No QDay x402 facilitator integration.** | QDay docs say one exists on Aevum testnet but publish no endpoint or contract (checked Dec 2026). Holdfast settles through its own escrow on Aevum and says so in the README. | P2 stretch item dropped. |
| **The problem sentence drops "none of the 115 Builder Challenge entries mention finality".** | We have not checked every entry, and every claim must link to evidence (Non-negotiable 4). The measured numbers come from `evidence/lag-*.json`. | A weaker sentence, but a true one. |
| **The lag sampler stopped at 120 min** (the session's background-job limit), not 150. | 719 samples; 261 blocks were timed from head to Verified (p50 77 min, p95 96 min), enough for the problem sentence. | — |
| **Node needs `NODE_USE_ENV_PROXY=1`** in this build container to reach the RPC. | The container's egress proxy; not needed on Render or a laptop. | Documented in scripts that touch the RPC. |

## Contract

| Decision | Why | Cost / note |
| --- | --- | --- |
| **Per-order EIP-3009 nonce = `keccak256(abi.encode(escrow, merchant, orderId))`** (`authorizationNonce`). | A relayer cannot reuse a payer's signature for another order, and the watchtower can re-submit the identical authorization after a rollback. | Payers sign one authorization per order. |
| **`receiveWithAuthorization`, never `transferWithAuthorization`.** | Only the escrow (the `to`) can execute it, so a front-runner cannot turn the signature into a plain transfer. Proven on the real tUSD8 in `test_fork_frontRunIntoTransferImpossible`. | — |
| **`settle` records the settler's `verifiedBatch` claim; the contract does not check it.** | Finality lives on L1/validators and is not readable from the EVM. The claim is audited off-chain by `pnpm verify` against `zkevm_*`. Stated as a limitation. | A merchant (its own funds) or its keeper could settle early; `pnpm verify` would flag it. |
| **Anyone may settle 24 h after payment**; before that only the merchant or its policy keeper, and only after `releaseAfter`. | If our keeper and servers vanish, funds still reach the rightful merchant. | — |
| **Policy (keeper, min hold, settle stage, instant max, per-payer cap) is on-chain and settable gaslessly** (`setPolicyWithSig`). | Merchants publish their delivery rules where buyers and agents can read them; merchants need no gas. | Exposure caps are advisory to delivery, not to payment: the contract never refuses a payment for exposure. |
| **Balance-delta check on every pull** (`ExactAmountNotReceived`). | Fee-on-transfer and lying tokens are rejected (`test_feeOnTransferToken_rejected`, `test_lyingToken_rejected`). | — |
| **Split the 3009 pull into a helper instead of `via-ir`.** | "Stack too deep" without changing the compiler pipeline the kit and the Shanghai check expect. | — |
| **Mock token gained `cancelAuthorization`.** | Real FiatTokenV2 tUSD8 has it (fork test), and the cancel-in-window threat needs it in tests. | — |

## Libraries, keeper, server

| Decision | Why | Cost / note |
| --- | --- | --- |
| **One SQLite file, derived state rebuilt from chain.** Stores only signed authorizations, webhook endpoints, delivery tokens, finality samples and rate-limit counters. | Brief. If the volume is lost, everything but stored authorizations rebuilds; the watchtower then covers only new payments. | Single instance. |
| **Delivery for agents needs a `deliverSignature`** from the payer, separate from the 3009 signature. | The 3009 signature becomes public calldata once mined; anyone watching the chain could replay `X-PAYMENT` to collect the goods. Tested: "a watcher who copies the on-chain authorization cannot collect the data". | One more signature per call. |
| **x402-like scheme name `holdfast-exact` on `aevum-testnet`**, not `exact` on a public network. | It is not interoperable with Coinbase's facilitator, and claiming the standard name would mislead. | Clients need our small client (`@holdfast/agent`) or the documented format. |
| **Hostile-402 guard runs before any signing** and caps the body at 32 KiB. | The agent never signs from text it was sent; it checks chain, asset, payTo, escrow, merchant allowlist, amounts and the merchant signature against values pinned locally. | — |
| **`:memory:` databases are never cached.** | Shared in-memory DBs broke test isolation. | — |
| **`WEBHOOK_SIGNING_SALT` must be set in production** (boot fails otherwise). | Salted IP hashes and session cookies are only as private as the salt. | — |

## Frontend

| Decision | Why | Cost / note |
| --- | --- | --- |
| **Next.js 16.4.6 instead of the kit's 16.4.3.** | The build on 16.4.3 stopped with a security error, and `pnpm audit` reported advisories fixed in 16.4.5 (e.g. GHSA-pc58-hwjq-p385). Smallest patch upgrade that clears them; no API changes. | Deviates from "keep the kit's versions", justified by the audit. |
| **Fonts are self-hosted** (`@fontsource-variable/*`: Space Grotesk, Inter Tight, JetBrains Mono). | No third-party requests (no analytics, strict CSP), no layout shift. | Slightly larger build. |
| **shadcn-style primitives written in-repo** (`cva`, `clsx`, `tailwind-merge`, Radix `Slot`) rather than the shadcn CLI. | The CLI needs network access to its registry and rewrites config; the primitives are a few small files. | Same API as shadcn/ui. |
| **Per-request CSP nonce in `proxy.ts`** with `strict-dynamic`; the root layout reads `headers()` so every page renders dynamically. | A strict script CSP with Next's inline bootstrap scripts needs a nonce per response. | No static HTML caching of pages. |
| **No vendor wallet SDK connectors** (MetaMask SDK, Coinbase SDK). MetaMask, Rabby and other extensions connect through the injected (EIP-6963) connector; phones through WalletConnect. | Both SDKs ship their own telemetry; Holdfast has no analytics. The CSP `connect-src` would block them anyway; removing them is the honest fix. | MetaMask Mobile deep-link onboarding is via WalletConnect instead. |
| **Burner keys in `sessionStorage`** (`holdfast:burner`), never sent to the server. | Non-negotiable 3. A tab close forgets the key; the burner only ever holds the demo price. | — |
| **Amber for soft (Paid … Verified), teal for final (Settled); never green for Paid.** | Green reads as "done". | — |

## Testing and evidence

| Decision | Why | Cost / note |
| --- | --- | --- |
| **E2E tests act as separate visitors** via an `x-e2e-client-ip` header that the server trusts **only when it runs with `E2E=1`**. | Per-IP drip and relay limits would otherwise make tests depend on each other. Production never sets `E2E`. | — |
| **Only chain-44005 runs are evidence.** `smoke:testnet` against a local stack writes `local-smoke-*.json` and never touches `docs/EVIDENCE.md`. | Local transactions with testnet explorer links would be false claims (Non-negotiable 4). | — |
| **The local stack runs real binaries, not `npx`, with children attached.** | Orphaned `next` servers from `npx` held ports and pointed at dead anvils. | — |
| **`test:report` counts a suite that fails to load as failed**, and a Playwright run that never starts as failed. | Vitest reports such suites' tests as "skipped"; calling that green would be dishonest. | — |
| **`forge build` runs again after Slither.** | crytic-compile rebuilds `contracts/out` without the test mocks the TypeScript suites deploy. | — |
| **Smoke `--payments` beyond the first fund fresh payers from the merchant**, not the drip. | The drip allows one per network per 10 minutes by design; the smoke must not weaken it. | Merchant spends a few cents of tUSD8, which returns on settle. |

## Deployment

| Decision | Why | Cost / note |
| --- | --- | --- |
| **One image, two processes** (`scripts/start-prod.mjs`): Next standalone server and the keeper loop, sharing `/data`. Each process gets only its own key; the keeper never sees the relayer, merchant or agent keys. | SQLite needs one volume; Render volumes attach to one service. "Each process owns one key." | If either process dies, the container exits and the host restarts it. |
| **`docker compose up` runs the production image against Aevum testnet.** The no-secrets local stack (anvil + AevumSim + keeper + web) is `pnpm dev:all`. | The local stack needs Foundry's `anvil`; `pnpm dev:all` is the faster path for judges with Foundry installed. | — |
| **Keeper cron fallback is opt-in** (`KEEPER_CRON_ENABLED` repository variable) and caches its index between runs. | Forks of the repo must not start settling with missing secrets; GitHub may delay scheduled runs, so the 24 h public settle is the final backstop. | — |
| **Deploy with Foundry's encrypted keystore** (`cast wallet import holdfast-deployer`), password from a file in the gitignored `.secrets/`. | No key in a file, an env var on the command line, or shell history. | — |
| **The image was built and run in this sandbox on 2026-12-10**: every page 200, `/api/health` reaches Aevum, SQLite (prebuilt `better-sqlite3`) writes to `/data`, runs as a non-root user, Docker health check `healthy`. The apt toolchain step was skipped there only because the sandbox cannot reach `deb.debian.org`; it stays in the Dockerfile as a fallback for platforms without a prebuilt binding. | Untested deploy config is a claim, not evidence. | Superseded by the slim image below (the first image was 1.98 GB). |
| **Slim image (445 MB, was 1.98 GB)**: the keeper is bundled with esbuild into one file, `keeper/dist/keeper.mjs` (`pnpm build:keeper`), with `better-sqlite3` left external and linked to the copy in Next's standalone output. The runtime stage copies only the standalone server, the keeper bundle, two scripts and `evidence/`; no workspace `node_modules`. Tested on 2026-12-10 the way Render runs it: `--memory=512m`, `PORT=10000`, a root-owned `/data`. Result: every page 200, the keeper indexed 40 events in one pass, every process uid 10001, 110 to 155 MB. | The 2 GB image took too long to build, push and pull on Render's free plan. | `start-prod.mjs` falls back to `tsx src/main.ts` when the bundle is missing, so local `pnpm start` still works. |
| **The keeper heartbeat reads the configured `KEEPER_ADDRESS` balance even without a key, and stores `null` when it can't read it** | It used to store `0`, so a keyless web host showed a funded keeper as "low". Never round a state. | |
| **Render's free plan, via a `render.yaml` Blueprint** (the owner's choice and budget; it replaces the Railway config). One free Docker service in Frankfurt, no disk; a free uptime monitor on `/api/health` keeps it awake. | The paid tier available to the owner starts at $25 a month. Measured under a 512 MB cap: web plus keeper use about 230 MB, and a fresh database rebuilds the payment index from chain in one 30-second pass (40 events, 39 payments). 750 free hours a month cover one service running all month. | The database resets on restart: `/monitor` history, rate-limit counters, webhook settings and the watchtower's stored authorizations are lost, so the watchtower covers only payments relayed since the last restart. Payments, policies and settlement are on chain and unaffected. |
| **The image starts as root only to `chown` the data disk, then drops to uid 10001 with `setpriv`** (`scripts/entrypoint.sh`). | Hosts such as Render mount the disk owned by root, so a non-root container could not write SQLite. Tested with a root-owned mount: the database is written by 10001, and every process runs as 10001. | — |
| **`TRUSTED_IP_HEADER=cf-connecting-ip` on Render**, and `/api/health` reports which client-IP headers arrive (presence only, never values). | Render serves through Cloudflare, which overwrites that header with the visitor's IP. The last `X-Forwarded-For` entry would be a proxy's address, putting every visitor in one rate-limit bucket. render.com was unreachable from the build sandbox, so the health field lets the operator confirm it after deploy. | If the header is missing, limits fall back to the last `X-Forwarded-For` entry: stricter, never looser. |
| **Deploy with `forge create`, not `forge script`.** | `forge script` forks state from the RPC and failed twice with "block … not found": Aevum's public RPC is a pool of nodes at different heights. `forge create` sends one legacy transaction and needs no fork. | The script cannot chain the policy step; `bootstrap:testnet` does that afterwards. |

## Aevum's public RPC is a load-balanced pool

Seen on 2026-12-10: `eth_blockNumber` went backwards (5,350,420, then 5,350,369), reads were stale, and the first testnet smoke failed twice because of it (`evidence/smoke-2026-12-10T12-24-22-444Z.json`).

| Decision | Why | Cost / note |
| --- | --- | --- |
| **Nonces (account and policy) are the max of three reads**; a send that fails with a stale-nonce error retries with nonce + 1, up to 3 times (`packages/server/src/sender.ts`). | One read from a lagging node signed the policy with an old nonce ("The policy signature is not the merchant's"). | Two extra reads per send. |
| **Relayer simulations retry** (`simulateFresh`, 3 tries, 1.5 s apart) before refusing a payment. | A lagging node said a freshly funded payer had no tUSD8. | A truly underfunded payer waits about 3 s longer for the refusal. |
| **A missing receipt or a replaced block is REORGED only after 2 consecutive observations by a node whose head has reached the paid block**; otherwise the stage is held and `degraded` is set. | A lagging node answers "no receipt" for a fresh transaction. Reporting a reorg on that would trigger the watchtower for nothing and frighten users. | A real reorg is reported one keeper pass (5 s) later. Proven by the new "lagging node" test and the chaos tests. |
| **Payment reads on the delivery path use `freshest()`** (3 parallel reads, the most advanced state wins, retried while all say unpaid); exposure reads use `maxRead`; the 402 response takes the tx hash from the relayer's own record when the indexer has not caught up. | Smoke #2: 3 of 20 agent calls were paid on chain but answered without a hash, and one was refused as "not paid", all from lagging nodes. | Up to about 4 s more on a genuinely unpaid order. A stale low exposure can no longer unlock instant delivery. |
| **The smoke test polls balance and payment reads** (10 × 3 s) before failing. | Same cause; the smoke must test Holdfast, not the load balancer. | — |

## Docs and media

| Decision | Why | Cost / note |
| --- | --- | --- |
| **The starter kit's README moved to `docs/STARTER_KIT.md`**; the root README is Holdfast's, in the brief's order. | Judges land on the root README. The kit's licence, notice and README stay in the repo. | — |
| **Videos are self-hosted at `/videos/*.mp4`; if missing, the slot links to `NEXT_PUBLIC_*_VIDEO_URL` instead of embedding it.** | An embedded YouTube frame loads a third party on page load, against "no analytics", and would need a CSP `frame-src` exception. A link loads nothing until clicked. | One extra click for visitors when the MP4 is not yet published. |
| **The header's finality pill shows only the soft zone below 1280 px, and nav labels never wrap.** | At 1920 px the hours-long soft zone pushed "Try it" and "Connect Wallet" onto two lines. | — |
| **The pitch video shows the full ladder to Settled on the local simulated chain, labelled "SIMULATED CHAIN (AevumSim, local) · not Aevum testnet" for the whole clip.** Every other shot is the live site on Aevum testnet, and every sped-up or slowed-down clip says so on screen. | Aevum's verifier was stalled from 01:42 UTC on recording day, so no testnet payment could reach Settled; showing a real receipt stuck at Batched, then the same code finishing on AevumSim, is honest about both. | Swap the clip for a testnet receipt at Settled once one exists (`record:demo --settled-receipt`). |
| **The voiceover is ElevenLabs text-to-speech, one line per segment, assembled by `scripts/video/build-video.py`, with captions burned into the picture.** | Lines are cut to their own footage, so the timing holds without manual editing, and the captions file comes from the same lines. | A human voiceover can replace `recordings/voice/*.mp3` without touching the script. |
| **The technical video films rendered views of the real files and captured output of real runs, not an editor screen recording.** Code keeps its line numbers; terminal output is the 2026-12-10 runs of the chaos test and `pnpm verify` replayed line by line. | This container has no desktop to film an editor; rendering the same text is exact and reproducible (`scripts/video/make-pages.py`, `record-tech.ts`). | The terminal views are labelled "captured run". |
| **The keeper decides an order is due by chain time: the later of the head block's timestamp and the wall clock.** | The contract checks `releaseAfter` against `block.timestamp`, which can run ahead of the server clock (anvil 1.10 adds at least 1 s per block). By wall clock alone, a due order was skipped; this is how CI's keeper tests failed once `stable` moved to Foundry 1.10.1. The settle simulation still guards against settling too early. | `keeper/src/pass.ts` `settleDue` |
| **CI pins Foundry to v1.10.1 instead of `stable`.** | A new `stable` release changed anvil's timestamps under the tests with no change in this repo. Bumping it is now a deliberate commit. | `.github/workflows/ci.yml` |
| **Video sources live in `web/src/lib/videos.ts`, not in the `"use client"` VideoSlot file.** | The homepage is a server component. A plain value it imports from a client module arrives as an opaque reference, so `src` was `undefined` and `/` showed "Video coming soon" while `/proof` worked. An e2e test now checks both pages render `<video>`. | `web/src/lib/videos.ts`, `web/e2e/pages.spec.ts` |
| **The chain counts as halted after 60 s without a new block, on the real chain only.** | Aevum stopped producing blocks for several minutes on 2026-12-10 while `/api/health` still said ok. Blocks normally come every 1–3 s, so 60 s is far outside normal; a head stamped ahead of the server clock counts as fresh. The local simulator's anvil mines only on demand, so it is exempt. `/api/finality/now` and `/api/health` report `headAgeSec` and `halted`; the site shows a banner. | `packages/server/src/stats.ts`, `web/src/components/ChainHaltBanner.tsx` |
| **`pnpm evidence:sync` adds escrow transactions found on chain to EVIDENCE.md, stamped with block time.** | Scripts log what they send, but payments through the live site and settles by the deployed keeper happen elsewhere. Reading the escrow's own events keeps "every escrow transaction" true without hand edits. | `scripts/evidence-sync.ts` |
| **Block time is quoted with its date and evidence file.** | It was 1.015 s on 2026-12-09 and 2.1 s on 2026-12-10 (`pnpm block-time`). The site's live number already showed the slower value, which contradicted a fixed "1.0 s". | `scripts/block-time.ts`, `evidence/blocktime-*.json` |
| **A held delivery says why: the amount is over the instant cap, or the payer is over its unsettled cap.** | During the verifier stall the demo agent passed the 0.20 tUSD8 per-payer cap, so its 0.01 calls were held while `/agents` said small calls are served at Paid, and the Try page always blamed the amount. `deliver()` now returns `why` and a one-sentence `explain`; the 402 rail passes it as `hold` in `X-PAYMENT-RESPONSE`; the agent log, CLI and Try page show it. | `packages/server/src/delivery.ts`, `agentrail.ts`, `agent/src/client.ts`, `web/src/components/Delivery.tsx` |
| **`pnpm fund:agent <tUSD8>` tops up the demo agent from the demo merchant.** | Agent spending lands in escrow and nothing settles back while the verifier is stalled, so the agent ran down to 0.03 tUSD8 while the merchant held 4.01, over its 2 tUSD8 cap. One transfer of 2.0 fixed both (agent 2.03, merchant 2.00). Keys stay in `.secrets/testnet.env`; the transfer is logged in EVIDENCE.md. | `scripts/fund-agent.ts` |
| **The merchant console shows three balances, each named by its source.** | It had labelled `tUSD8.balanceOf(merchant)` as "Settled · spendable, from verified batches", but no testnet payment has settled; the balance came from faucet funds. Now "Settled to you" is the sum of the merchant's escrow Settled events, "Paid · in flight" is `unsettledOf`, and "In your wallet" is `balanceOf`, which counts any source. | `web/src/app/api/merchant/orders/route.ts`, `packages/server/src/indexer.ts` (`settledTotal`), `web/src/app/merchant/MerchantClient.tsx` |
| **`pnpm verify` builds the contract if it can, and otherwise skips only the bytecode check.** | Build output is not committed, so a fresh clone crashed. Comparing bytecode needs the compiler; the other checks (admin surface from the committed ABI, conservation, no settle before Verified, evidence mined) need only the RPC. A skipped check is printed, and the final line counts it. | `scripts/verify.ts`, `.github/workflows/ci.yml` (`verify-fresh-clone`) |
| **Totals on `/proof` come from a COUNT query, never from the length of a display list.** | The page took "Payments indexed" from a list capped at 50 rows; it read 50 exactly when the chain had 50 payments, and would have kept reading 50 after that. `paymentCounts()` groups every indexed payment by state. | `packages/server/src/indexer.ts`, `web/src/app/api/proof/route.ts`, `web/src/app/proof/ProofClient.tsx` |
