# Video scripts

There are two videos, each **3:00 or shorter**. Footage comes from `pnpm record:demo` (Playwright, 1920×1080, one clip per shot) run against the live site. The voiceover is recorded separately. The final files go to `web/public/videos/pitch.mp4` and `tech.mp4`, with a `.jpg` poster and a `.vtt` caption file beside each. `/` and `/proof` play them, and if a file is missing they link to `NEXT_PUBLIC_PITCH_VIDEO_URL` or `NEXT_PUBLIC_TECH_VIDEO_URL` instead.

Every number spoken below comes from the evidence. Before recording, check it against `/monitor` and `evidence/lag-*.json`. The live soft-zone number changes; read it from the screen.

---

## 1. Pitch: user, problem, demo (target 2:55)

| Time | Shot (`record:demo` clip) | Narration | On-screen caption |
| --- | --- | --- | --- |
| 0:00–0:15 | `hero`, first 5 s, on the soft-zone band | "On Aevum, Paid arrives in one second. Final arrives about 83 minutes later, and on a bad day hours later. Every app treats the two as the same thing." | **Paid ≠ final** |
| 0:15–0:45 | `hero`, scrolled to "The problem, measured"; then a still of the explorer showing "Success" and of the kit's `Checkout.sol` transfer line | "Meet Ada. She sells digital goods online, and her AI agent sells API calls. When a buyer pays, the explorer says Success, and the official starter kit sends tUSD8 straight to her at block one. But QDay's own consensus docs say that block can still be reorganized until validators verify its batch. Right now that gap is" (read the live number) "blocks." | QDay docs: "reorganizations can occur until a batch is finalized" |
| 0:45–1:10 | `try-small` | "With Holdfast, a buyer with no wallet and no gas gets a demo wallet in the browser, signs once, and our relayer pays the gas. The money is in escrow, Paid, in about a second. This item costs a cent, within Ada's instant-delivery cap, so it is delivered now." | No wallet · no gas · Paid in ~1 s |
| 1:10–1:40 | `try-large`, then `ladder` | "This one costs fifty cents, above her cap. It shows Paid, and it climbs the ladder: in a batch, virtualized, verified. Only then does our keeper settle, and only then is it delivered." | Delivered at **Settled** |
| 1:40–2:00 | `ladder` with a receipt at Settled (`--settled-receipt`) | "The receipt shows the evidence for every stage: the batch, the verified batch, the settle transaction." | Every stage links to the chain |
| 2:00–2:15 | `merchant` | "Ada's console separates Settled money from money in flight. Her policy lives on chain, and she changed it without paying gas." | Settled vs in flight |
| 2:15–2:30 | `agents` | "Her agent sells data over HTTP 402. A buyer agent pays, gets small calls instantly, and waits for Settled on large ones, under the same rules." | HTTP 402 · same rules for agents |
| 2:30–2:45 | `proof` | "Why trust it? The escrow has no owner, no admin and no upgrade. If our keeper vanished, anyone could settle after 24 hours. Run `pnpm verify` and check it all yourself, without keys." | No admin · `pnpm verify` · 75 + 153 + 22 tests |
| 2:45–2:55 | `hero` last frame | "Holdfast: paid when it's paid, settled when it's final." | URL on screen |

## 2. Technical walkthrough: architecture, transactions, tests (target 2:55)

| Time | Shot | Narration | Caption |
| --- | --- | --- | --- |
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
