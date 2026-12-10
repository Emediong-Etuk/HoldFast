#!/usr/bin/env python3
"""Cuts recorded footage to its narration and builds the two submission videos.

    python3 scripts/video/build-video.py pitch tech      # or just one of them

Inputs (not in git, see docs/VIDEO_SCRIPTS.md):
  recordings/<shot>.webm           `pnpm record:demo` against the live site (pitch)
  recordings/sim/ladder.webm       `pnpm record:demo --shots ladder` against the local simulated chain
  recordings/tech/<shot>.webm      `scripts/video/record-tech.ts` (tech)
  recordings/voice/[tech/]NN.mp3   one narration line per segment
Outputs: web/public/videos/<name>.mp4 with captions burned in, plus <name>.vtt and <name>.jpg.

Every clip that is sped up or slowed down says so on screen; footage from the local simulated chain is
labelled as such for its whole length. Fails if a video is longer than 3:00.
"""
import json
import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
REC = os.path.join(ROOT, "recordings")
OUT = os.path.join(ROOT, "web", "public", "videos")
FONT_DIR = "/usr/share/fonts/opentype/inter"
FONT = os.path.join(FONT_DIR, "Inter-SemiBold.otf")
LEAD, TAIL = 0.3, 0.6  # silence before and after each narration line
SITE = "holdfast-bny6.onrender.com"
REPO = "github.com/emediong-etuk/holdfast"

# Segment: (voice file, clip under recordings/ or None for the closing still, start s,
#           source length s or None to match the narration, label, caption cues [(start, end, text)])
SPECS = {
    "pitch": {
        "voice": "voice",
        "segments": [
            ("01", "hero.webm", 0, None, "Paid is not final", [
                (0, 3.44, "On Aevum, a payment looks successful in about a second."),
                (3.84, 8.16, "But that block is only final once validators verify its batch."),
                (8.32, 10.72, "Until then, it can still be rolled back.")]),
            ("02", "monitor.webm", 0, None, "Live Aevum testnet · normal gap p50 about 83 min", [
                (0, 5.2, "We measured that gap on the Aevum testnet: about 83 minutes on a normal day."),
                (5.6, 10.64, "As we recorded this, the verifier had been stalled for over 17 hours."),
                (10.88, 14.72, "Yet most checkouts treat paid and final as the same thing.")]),
            ("03", "try-small.webm", 1, 47, "No wallet · no gas · Paid in about 1 s", [
                (0, 2.04, "Holdfast keeps them apart."),
                (2.32, 9.88, "A buyer with no wallet and no gas gets a demo wallet in the browser, signs once, and our relayer pays the gas."),
                (10.08, 16.56, "About a second later, the money is Paid: locked in an escrow with no owner, not yet with the merchant."),
                (16.68, 22.8, "This item costs one cent, under the merchant's instant-delivery limit, so it's delivered right away.")]),
            ("04", "try-large.webm", 28, 16, "Above the limit: delivered at Settled", [
                (0, 3.2, "This one costs fifty cents, above that limit."),
                (3.6, 7.12, "It's Paid too, but the order is held until it's Settled."),
                (7.2, 10.0, "The money stays safe in escrow while it waits.")]),
            ("05", "ladder.webm", 34, None, "Live Aevum testnet · verifier stalled · stops at Batched", [
                (0, 6.84, "Every receipt climbs a finality ladder, with chain evidence at each stage: the block, then the batch."),
                (7.12, 12.08, "On testnet today, it stops at Batched, because Aevum's verifier is stalled."),
                (12.32, 15.92, "Holdfast never shows Settled before the batch is verified.")]),
            ("06", "sim/ladder.webm", 16.6, 10.8, "SIMULATED CHAIN (AevumSim, local) · not Aevum testnet", [
                (0, 5.52, "Here is the same code on our local simulated chain, where verification takes seconds."),
                (5.76, 11.68, "The batch is posted, then verified, and only then does the keeper settle and pay the merchant.")]),
            ("07", "merchant.webm", 0, 11.7, "Settled vs in flight · gasless policy on chain", [
                (0, 6.76, "The merchant console lists every order at its real stage, and keeps settled money apart from money in flight."),
                (7.04, 13.28, "The merchant's policy, meaning the hold time, the settle stage and the keeper, lives on chain,"),
                (13.32, 16.56, "and they change it with a signature, without paying gas.")]),
            ("08", "agents.webm", 3, None, "HTTP 402 · same rules for agents", [
                (0, 4.8, "AI agents pay the same way, over HTTP 402."),
                (4.96, 7.12, "Small calls are served at Paid."),
                (7.2, 12.4, "When an agent's unsettled spend reaches its cap, the next calls wait for Settled."),
                (12.44, 16.8, "And the agent refuses any payment request that doesn't match what it pinned.")]),
            ("09", "proof.webm", 0, None, "No owner · no admin · pnpm verify", [
                (0, 0.96, "Why trust it?"),
                (1.36, 5.2, "The escrow has no owner, no admin and no upgrade path."),
                (5.6, 9.6, "If our keeper disappears, anyone can settle after 24 hours."),
                (10.08, 16.0, "Every transaction is listed here, and one command checks it all against the chain, with no keys.")]),
            ("10", None, 0, None, SITE, [
                (0, 1.12, "Holdfast."),
                (1.36, 4.64, "Paid when it's paid. Settled when it's final.")]),
        ],
    },
    "tech": {
        "voice": "voice/tech",
        "segments": [
            ("01", "tech/docs.webm", 2, None, "Architecture · live /docs", [
                (0, 2.04, "Holdfast has four parts."),
                (2.24, 4.2, "A contract with no admin."),
                (4.4, 11.32, "A web app that signs quotes, relays gasless payments and serves an HTTP 402 rail for agents."),
                (11.52, 15.2, "A keeper that indexes, settles and watches for rollbacks."),
                (15.36, 20.48, "And a finality library over Aevum's zkevm RPC methods.")]),
            ("02", "tech/pay.webm", 0, None, "contracts/src/HoldfastEscrow.sol · pay", [
                (0, 3.24, "A merchant signs an EIP-712 quote."),
                (3.52, 10.0, "The buyer signs a tUSD8 receive-with-authorization to the escrow, for exactly that amount."),
                (10.24, 14.16, "Its nonce is derived from the escrow, the merchant and the order,"),
                (14.24, 20.0, "so an order can be paid at most once, and the same signature can be re-submitted after a rollback.")]),
            ("03", "tech/settle.webm", 0, None, "contracts/src/HoldfastEscrow.sol · settle", [
                (0, 4.4, "The states are QDay's own: Paid, Settled and Refunded."),
                (4.8, 11.44, "Before 24 hours, only the merchant or their policy keeper can settle, and only after the hold."),
                (11.6, 13.32, "After that, anyone can."),
                (13.52, 16.4, "Either way, the money goes only to the merchant.")]),
            ("04", "tech/finality.webm", 0, None, "packages/finality · what Verified means", [
                (0, 2.32, "Verified is never a guess."),
                (2.56, 10.16, "Aevum's RPC must report the block as consolidated, and the block must be at or below the consolidated frontier."),
                (10.64, 15.04, "If a reply is missing or inconsistent, the stage does not move.")]),
            ("05", "tech/chaos.webm", 0, None, "Keeper chaos test · captured run", [
                (0, 3.96, "In the chaos test, we roll the chain back after a payment."),
                (4.24, 9.52, "The keeper sees it as reorged, the watchtower re-submits the payer's original signature,"),
                (9.6, 13.2, "and the order is paid again and settled exactly once.")]),
            ("06", "tech/explorer.webm", 3, None, "Aevum testnet explorer · a real gasless payment", [
                (0, 4.72, "This is a real gasless payment on Aevum testnet, sent through the live site."),
                (5.2, 11.04, "Our relayer paid the gas, and the tUSD8 went into the escrow, not to the merchant.")]),
            ("07", "tech/verify.webm", 0, None, "pnpm verify · Aevum testnet · no keys · captured run", [
                (0, 2.96, "pnpm verify needs no keys."),
                (3.28, 7.12, "It checks the deployed bytecode and that there is no admin function,"),
                (7.2, 13.12, "then replays every event: funds conserved, and nothing settled before its batch was verified."),
                (13.6, 17.92, "Today it counts zero settles, because Aevum's verifier is stalled.")]),
            ("08", "tech/tests.webm", 0, None, "docs/TEST_REPORT.md", [
                (0, 7.24, "75 contract tests, with fuzzing at 10,000 runs, invariant tests, and full branch coverage."),
                (7.52, 15.76, "153 TypeScript tests, 22 end-to-end browser tests, and Slither with no high or medium findings.")]),
            ("09", "tech/limits.webm", 2, None, "Honest limitations · live /proof", [
                (0, 2.32, "And the limits, stated plainly."),
                (2.56, 9.48, "The contract cannot see finality, so the verified batch passed to settle is a claim that we audit off-chain."),
                (9.68, 17.36, "And Holdfast stops at Verified: the commitment to Abelian's proof-of-work chain isn't visible from the L2 RPC.")]),
            ("10", None, 0, None, f"{SITE}  ·  {REPO}", [
                (0, 1.2, "Holdfast."),
                (1.28, 5.84, "The code, the evidence and every transaction are in the repository.")]),
        ],
    },
}

CAPTION_STYLE = ("FontName=Inter,FontSize=11,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H50000000,"
                 "BorderStyle=3,Outline=5,Shadow=0,MarginV=20,MarginL=40,MarginR=40,Alignment=2")


def run(*args):
    subprocess.run(args, check=True)


def duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json", path],
                         check=True, capture_output=True, text=True).stdout
    return float(json.loads(out)["format"]["duration"])


def stamp(t, sep):
    h, rem = divmod(t, 3600)
    m, s = divmod(rem, 60)
    return f"{int(h):02d}:{int(m):02d}:{s:06.3f}".replace(".", sep)


def build(name):
    spec = SPECS[name]
    tmp = tempfile.mkdtemp(prefix=f"{name}-")
    parts, cues, clock = [], [], 0.0
    for i, (voice, clip, start, srclen, label, lines) in enumerate(spec["segments"]):
        audio = os.path.join(REC, spec["voice"], f"{voice}.mp3")
        length = LEAD + duration(audio) + TAIL
        speednote = ""
        if clip is None:  # closing card: a still of the live landing page, held
            still = os.path.join(tmp, "still.png")
            run("ffmpeg", "-v", "error", "-y", "-ss", "3", "-i", os.path.join(REC, "hero.webm"), "-frames:v", "1", still)
            src = ["-loop", "1", "-t", f"{length:.3f}", "-i", still]
            vf = "fps=30"
        else:
            path = os.path.join(REC, clip)
            take = min(srclen if srclen else length, duration(path) - start)
            factor = length / take  # >1 slows down, <1 speeds up
            if abs(factor - 1) > 0.08:
                speednote = f"  ·  {1 / factor:.1f}× speed"
            src = ["-ss", f"{start}", "-t", f"{take:.3f}", "-i", path]
            vf = f"setpts=PTS*{factor:.5f},fps=30,tpad=stop_mode=clone:stop_duration=1"
        labelfile = os.path.join(tmp, f"label{i}.txt")
        with open(labelfile, "w") as f:
            f.write(label + speednote)
        sim = "SIMULATED" in label
        box = "0xB45309@0.95" if sim else "0x0B1220@0.88"
        draw = (f"drawtext=fontfile={FONT}:textfile={labelfile}:fontsize={38 if sim else 30}:fontcolor=white:"
                f"box=1:boxcolor={box}:boxborderw=16:x=w-tw-56:y=96")
        part = os.path.join(tmp, f"{i:02d}.mp4")
        run("ffmpeg", "-v", "error", "-y", *src, "-i", audio,
            "-filter_complex",
            f"[0:v]{vf},scale=1920:1080:flags=lanczos,setsar=1,{draw},trim=duration={length:.3f}[v];"
            f"[1:a]adelay={int(LEAD * 1000)}:all=1,apad,atrim=duration={length:.3f},"
            f"loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[a]",
            "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "medium", "-crf", "21",
            "-pix_fmt", "yuv420p", "-r", "30", "-c:a", "aac", "-b:a", "160k", "-ac", "2", part)
        parts.append(part)
        cues += [(clock + LEAD + a, clock + LEAD + b, text) for a, b, text in lines]
        clock += duration(part)

    listing = os.path.join(tmp, "list.txt")
    with open(listing, "w") as f:
        f.writelines(f"file '{p}'\n" for p in parts)
    joined = os.path.join(tmp, "joined.mp4")
    run("ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", listing, "-c", "copy", joined)

    srt = os.path.join(tmp, f"{name}.srt")
    with open(srt, "w") as f:
        for n, (a, b, text) in enumerate(cues, 1):
            f.write(f"{n}\n{stamp(a, ',')} --> {stamp(b, ',')}\n{text}\n\n")
    with open(os.path.join(OUT, f"{name}.vtt"), "w") as f:
        f.write("WEBVTT\n\n")
        for n, (a, b, text) in enumerate(cues, 1):
            f.write(f"{n}\n{stamp(a, '.')} --> {stamp(b, '.')}\n{text}\n\n")

    mp4 = os.path.join(OUT, f"{name}.mp4")
    run("ffmpeg", "-v", "error", "-y", "-i", joined,
        "-vf", f"subtitles={srt}:fontsdir={FONT_DIR}:force_style='{CAPTION_STYLE}'",
        "-c:v", "libx264", "-preset", "medium", "-crf", "22", "-pix_fmt", "yuv420p",
        "-c:a", "copy", "-movflags", "+faststart", mp4)
    run("ffmpeg", "-v", "error", "-y", "-ss", "2", "-i", mp4, "-frames:v", "1", "-q:v", "3",
        os.path.join(OUT, f"{name}.jpg"))
    total = duration(mp4)
    print(f"{name}.mp4 {total:.1f} s, {os.path.getsize(mp4) / 1e6:.1f} MB, {len(cues)} captions (burned in and in {name}.vtt)")
    if total > 180:
        raise SystemExit(f"{name} is too long: the challenge allows 3:00")


def main():
    names = sys.argv[1:] or list(SPECS)
    os.makedirs(OUT, exist_ok=True)
    for n in names:
        build(n)


if __name__ == "__main__":
    main()
