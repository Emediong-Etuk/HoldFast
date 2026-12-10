# Video scripts

There are two videos, each **3:00 or shorter**. Footage comes from `pnpm record:demo` (Playwright, 1920×1080, one clip per shot) run against the live site. The voiceover is recorded separately. The final files go to `web/public/videos/pitch.mp4` and `tech.mp4`, with a `.jpg` poster and a `.vtt` caption file beside each. `/` and `/proof` play them, and if a file is missing they link to `NEXT_PUBLIC_PITCH_VIDEO_URL` or `NEXT_PUBLIC_TECH_VIDEO_URL` instead.

Every number spoken below comes from the evidence. Before recording, check it against `/monitor` and `evidence/lag-*.json`. The live soft-zone number changes; read it from the screen.

---

## 1. Pitch: as recorded (2:29)

`web/public/videos/pitch.mp4` was built on 2026-12-10 by `pnpm build:videos` (`scripts/video/build-video.py`) from `record:demo` footage of the live site and one clip from the local simulated chain. The voiceover is ElevenLabs text-to-speech (voice "Ryan, American documentary narrator"), one line per segment. Captions are burned into the picture, so they survive an upload to YouTube or DoraHacks, and are also in `pitch.vtt`. The script differs from the first draft because Aevum's verifier was stalled from 01:42 UTC that day: no testnet payment could reach Settled, so the full ladder is shown on AevumSim and labelled as simulated for its whole length. Every sped-up or slowed-down clip says so on screen.

| # | Footage | Narration | On-screen label |
| --- | --- | --- | --- |
| 1 | `hero` (live) | "On Aevum, a payment looks successful in about a second. But that block is only final once validators verify its batch. Until then, it can still be rolled back." | Paid is not final |
| 2 | `monitor` (live) | "We measured that gap on the Aevum testnet: about eighty-three minutes on a normal day. As we recorded this, the verifier had been stalled for over seventeen hours. Yet most checkouts treat paid and final as the same thing." | Live Aevum testnet · normal gap p50 about 83 min |
| 3 | `try-small` (live, 2×) | "Holdfast keeps them apart. A buyer with no wallet and no gas gets a demo wallet in the browser, signs once, and our relayer pays the gas. About a second later, the money is Paid: locked in an escrow with no owner, not yet with the merchant. This item costs one cent, under the merchant's instant-delivery limit, so it's delivered right away." | No wallet · no gas · Paid in about 1 s |
| 4 | `try-large` (live, 1.5×) | "This one costs fifty cents, above that limit. It's Paid too, but the order is held until it's Settled. The money stays safe in escrow while it waits." | Above the limit: delivered at Settled |
| 5 | `ladder` (live) | "Every receipt climbs a finality ladder, with chain evidence at each stage: the block, then the batch. On testnet today, it stops at Batched, because Aevum's verifier is stalled. Holdfast never shows Settled before the batch is verified." | Live Aevum testnet · verifier stalled · stops at Batched |
| 6 | `ladder` on the local stack (`SIM_VERIFY_MS=8000`) | "Here is the same code on our local simulated chain, where verification takes seconds. The batch is posted, then verified, and only then does the keeper settle and pay the merchant." | **SIMULATED CHAIN (AevumSim, local) · not Aevum testnet** |
| 7 | `merchant` (live, 0.7×) | "The merchant console lists every order at its real stage, and keeps settled money apart from money in flight. The merchant's policy, meaning the hold time, the settle stage and the keeper, lives on chain, and they change it with a signature, without paying gas." | Settled vs in flight · gasless policy on chain |
| 8 | `agents` (live) | "AI agents pay the same way, over HTTP 402. Small calls are served at Paid. When an agent's unsettled spend reaches its cap, the next calls wait for Settled. And the agent refuses any payment request that doesn't match what it pinned." | HTTP 402 · same rules for agents |
| 9 | `proof` (live) | "Why trust it? The escrow has no owner, no admin and no upgrade path. If our keeper disappears, anyone can settle after twenty-four hours. Every transaction is listed here, and one command checks it all against the chain, with no keys." | No owner · no admin · pnpm verify |
| 10 | `hero` still | "Holdfast. Paid when it's paid. Settled when it's final." | holdfast-bny6.onrender.com |

To rebuild it: record the footage (below), put the narration lines in `recordings/voice/01.mp3` … `10.mp3`, then run `pnpm build:videos pitch`. It writes `pitch.mp4`, `pitch.vtt` and `pitch.jpg`, and fails if the video is over 3:00. Once a testnet payment reaches Settled, re-record `ladder` with `--settled-receipt` and swap segment 6 for it.

## 2. Technical walkthrough: as recorded (2:42)

The test counts spoken at the end (153 TypeScript, 22 end to end) were current when it was recorded on 2026-12-10. Tests added later that day (chain-halt detection, video players) bring them to 156 and 23; see [TEST_REPORT.md](TEST_REPORT.md).

`web/public/videos/tech.mp4`, built the same way (`pnpm build:videos tech`), captions burned in and in `tech.vtt`. Code views are real excerpts of the repository with their line numbers, rendered by `scripts/video/make-pages.py`; terminal views replay the captured output of real runs on 2026-12-10 (the chaos test, and `pnpm verify` against Aevum testnet); the explorer, `/docs` and `/proof` shots are live. All are filmed by `scripts/video/record-tech.ts`.

| # | Footage | Narration | On-screen label |
| --- | --- | --- | --- |
| 1 | live `/docs`, architecture diagram | "Holdfast has four parts. A contract with no admin. A web app that signs quotes, relays gasless payments and serves an HTTP 402 rail for agents. A keeper that indexes, settles and watches for rollbacks. And a finality library over Aevum's zkevm RPC methods." | Architecture · live /docs |
| 2 | `HoldfastEscrow.sol` 193–209, 316–319 | "A merchant signs an EIP-712 quote. The buyer signs a tUSD8 receive-with-authorization to the escrow, for exactly that amount. Its nonce is derived from the escrow, the merchant and the order, so an order can be paid at most once, and the same signature can be re-submitted after a rollback." | contracts/src/HoldfastEscrow.sol · pay |
| 3 | `HoldfastEscrow.sol` 433–452, 91 | "The states are QDay's own: Paid, Settled and Refunded. Before twenty-four hours, only the merchant or their policy keeper can settle, and only after the hold. After that, anyone can. Either way, the money goes only to the merchant." | contracts/src/HoldfastEscrow.sol · settle |
| 4 | `packages/finality/src/sources.ts` 14–17, 62–79 | "Verified is never a guess. Aevum's RPC must report the block as consolidated, and the block must be at or below the consolidated frontier. If a reply is missing or inconsistent, the stage does not move." | packages/finality · what Verified means |
| 5 | terminal: `pnpm vitest run keeper/test/keeper.test.ts -t CHAOS` | "In the chaos test, we roll the chain back after a payment. The keeper sees it as reorged, the watchtower re-submits the payer's original signature, and the order is paid again and settled exactly once." | Keeper chaos test · captured run |
| 6 | explorer: payment `0x4ae641f1…` (relayer → escrow, 0.01 tUSD8) | "This is a real gasless payment on Aevum testnet, sent through the live site. Our relayer paid the gas, and the tUSD8 went into the escrow, not to the merchant." | Aevum testnet explorer · a real gasless payment |
| 7 | terminal: `pnpm verify` against testnet | "pnpm verify needs no keys. It checks the deployed bytecode and that there is no admin function, then replays every event: funds conserved, and nothing settled before its batch was verified. Today it counts zero settles, because Aevum's verifier is stalled." | pnpm verify · Aevum testnet · no keys · captured run |
| 8 | `docs/TEST_REPORT.md` | "Seventy-five contract tests, with fuzzing at ten thousand runs, invariant tests, and full branch coverage. A hundred and fifty-three TypeScript tests, twenty-two end-to-end browser tests, and Slither with no high or medium findings." | docs/TEST_REPORT.md |
| 9 | live `/proof`, limitations card | "And the limits, stated plainly. The contract cannot see finality, so the verified batch passed to settle is a claim that we audit off-chain. And Holdfast stops at Verified: the commitment to Abelian's proof-of-work chain isn't visible from the L2 RPC." | Honest limitations · live /proof |
| 10 | landing page still | "Holdfast. The code, the evidence and every transaction are in the repository." | site and repository URLs |

The first draft said Verified also needs "its batch at or below the verified batch". The code checks `zkevm_isBlockConsolidated` and the consolidated frontier, so the narration says that.

--- | --- | --- | --- |
| 0:00–0:20 | `docs` (architecture diagram) | "There are four parts. A contract with no admin. A web app that signs quotes, relays gasless payments and serves a 402 rail. A keeper that indexes, settles and watches for rollbacks. And a finality library over Aevum's `zkevm_*` methods." | Contract · web · keeper · finality |
| 0:20–1:00 | Editor: `HoldfastEscrow.sol` (`payWithAuthorization`, `authorizationNonce`, `_settleOne`, `PUBLIC_SETTLE_DELAY`) | "A merchant signs an EIP-712 quote. The buyer signs tUSD8's `receiveWithAuthorization` to the escrow for exactly the amount, with a nonce derived from the escrow, merchant and order, so an order is paid once at most, even if we re-submit it. The states are QDay's: Paid, Settled, Refunded. Only the merchant's policy keeper or the merchant can settle, after a hold, and anyone can after 24 hours. Invariants: funds are conserved, and nothing is ever released to anyone but the merchant or the payer." | Per-order 3009 nonce · no admin |
| 1:00–1:40 | Editor: `packages/finality/src/sources.ts`, then a terminal running `pnpm vitest run keeper/test/keeper.test.ts -t CHAOS` | "Verified means three RPC facts agree: the block is consolidated, it is at or below the consolidated block, and its batch is at or below the verified batch. Missing data never moves a stage forward. The indexer trusts logs only at or below the verified block. In the chaos test, we roll the chain back: the watchtower re-submits the payer's original signature, and the payment settles exactly once." | Verified = 3 RPC facts · settle exactly once |
| 1:40–2:20 | Explorer: a payment tx from `docs/EVIDENCE.md`, then a settle tx and its `Settled` log with `verifiedBatch`, then a terminal running `pnpm verify` | "Here is a real gasless payment on Aevum testnet, and here is its settle, carrying the verified batch it observed. `pnpm verify` replays every event: settled only after its batch was verified, funds conserved, no admin surface." | Real Aevum transactions |
| 2:20–2:55 | `docs/TEST_REPORT.md`, then `proof` limitations card | "75 contract tests, including fuzzing at 10,000 runs and invariants; 99% line and 100% branch coverage; 153 TypeScript tests; 22 end-to-end tests; and a smoke run on testnet. The limits: the contract cannot see finality itself, so the verified batch is a claim we audit off-chain, and we stop at Verified, before Abelian." | Tests · honest limits |

---

## Recording and editing

1. **Record the footage.** If the shots spend from the demo drip, wait 10 minutes between runs that drip.

   ```bash
   pnpm record:demo --url https://<host> --out recordings
   ```

   To record the full ladder, pass a receipt that has already reached Settled:

   ```bash
   pnpm record:demo --url https://<host> --shots ladder --settled-receipt /receipt/<merchant>/<orderId>
   ```

2. **Trim each clip to its slot** (example: 4 s in, 25 s long):

   ```bash
   ffmpeg -y -ss 4 -t 25 -i recordings/try-small.webm -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -r 30 -an cut/02-try-small.mp4
   ```

3. **Join the cut clips in order.** Each line of `cut/pitch.txt` reads `file '01-hero.mp4'`.

   ```bash
   ffmpeg -y -f concat -safe 0 -i cut/pitch.txt -c copy cut/pitch-video.mp4
   ```

4. **Add the voiceover and burn in the captions.** `docs/captions/pitch.srt` holds the caption column above, with times.

   ```bash
   ffmpeg -y -i cut/pitch-video.mp4 -i voice/pitch.wav -vf "subtitles=docs/captions/pitch.srt:force_style='FontName=Inter,FontSize=22,PrimaryColour=&H00FFFFFF,OutlineColour=&H80000000,BorderStyle=3'" -c:v libx264 -preset slow -crf 22 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart -shortest web/public/videos/pitch.mp4
   ```

5. **Make the captions track and the poster:**

   ```bash
   ffmpeg -y -i docs/captions/pitch.srt web/public/videos/pitch.vtt
   ```

   ```bash
   ffmpeg -y -ss 2 -i web/public/videos/pitch.mp4 -frames:v 1 -q:v 3 web/public/videos/pitch.jpg
   ```

6. **Check the length (must be ≤ 180 s) and the size (under 25 MB):**

   ```bash
   d=$(ffprobe -v error -show_entries format=duration -of csv=p=0 web/public/videos/pitch.mp4); echo "$d s"; awk -v d="$d" 'BEGIN{exit !(d<=180)}' && echo OK || echo "TOO LONG"
   ```

   ```bash
   du -h web/public/videos/pitch.mp4
   ```

7. **Make the README's ladder GIF** from the `ladder` clip:

   ```bash
   ffmpeg -y -ss 1 -t 20 -i recordings/ladder.webm -vf "fps=12,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse" docs/media/ladder.gif
   ```

Repeat steps 2–6 for `tech`.
