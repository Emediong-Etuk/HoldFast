#!/usr/bin/env python3
"""Cuts the record:demo clips to the narration and joins them into the pitch video.

    python3 scripts/build-pitch-video.py

Inputs (not in git): recordings/<shot>.webm from `pnpm record:demo` against the live site,
recordings/sim/ladder.webm from `pnpm record:demo --url <local stack>`, and recordings/voice/NN.mp3,
one narration line per segment. Outputs: web/public/videos/pitch.mp4, pitch.vtt and pitch.jpg.

A clip that is sped up or slowed down says so on screen, and footage from the local simulated chain
is labelled as such for its whole length.
"""
import json
import os
import subprocess
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REC = os.path.join(ROOT, "recordings")
OUT = os.path.join(ROOT, "web", "public", "videos")
FONT = "/usr/share/fonts/opentype/inter/Inter-SemiBold.otf"
LEAD, TAIL = 0.3, 0.6  # silence before and after each narration line
URL = "holdfast-bny6.onrender.com"

# (voice, clip, start s, source length s or None for "to fit", label, narration cues [(start, end, text)])
SEGMENTS = [
    ("01", "hero.webm", 0, None, "Paid is not final", [
        (0, 3.44, "On Aevum, a payment looks successful in about a second."),
        (3.84, 8.16, "But that block is only final once validators verify its batch."),
        (8.32, 10.72, "Until then, it can still be rolled back.")]),
    ("02", "monitor.webm", 0, None, "Live Aevum testnet · normal gap p50 about 83 min", [
        (0, 5.2, "We measured that gap on the Aevum testnet: about eighty-three minutes on a normal day."),
        (5.6, 10.64, "As we recorded this, the verifier had been stalled for over seventeen hours."),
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
        (5.6, 9.6, "If our keeper disappears, anyone can settle after twenty-four hours."),
        (10.08, 16.0, "Every transaction is listed here, and one command checks it all against the chain, with no keys.")]),
    ("10", None, 0, None, URL, [
        (0, 1.12, "Holdfast."),
        (1.36, 4.64, "Paid when it's paid. Settled when it's final.")]),
]


def run(*args):
    subprocess.run(args, check=True)


def duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json", path],
                         check=True, capture_output=True, text=True).stdout
    return float(json.loads(out)["format"]["duration"])


def ts(t):
    h, rem = divmod(t, 3600)
    m, s = divmod(rem, 60)
    return f"{int(h):02d}:{int(m):02d}:{s:06.3f}"


def main():
    os.makedirs(OUT, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix="pitch-")
    parts, cues, clock = [], [], 0.0
    for i, (voice, clip, start, srclen, label, lines) in enumerate(SEGMENTS):
        audio = os.path.join(REC, "voice", f"{voice}.mp3")
        length = LEAD + duration(audio) + TAIL
        labelfile = os.path.join(tmp, f"label{i}.txt")
        speednote = ""
        if clip is None:  # closing card: a still of the hero once loaded, held
            src = ["-loop", "1", "-t", f"{length:.3f}", "-i", os.path.join(tmp, "hero0.png")]
            run("ffmpeg", "-v", "error", "-y", "-ss", "3", "-i", os.path.join(REC, "hero.webm"), "-frames:v", "1",
                os.path.join(tmp, "hero0.png"))
            vf = "fps=30"
        else:
            path = os.path.join(REC, clip)
            take = srclen if srclen else length
            take = min(take, duration(path) - start)
            factor = length / take  # >1 slows down, <1 speeds up
            if abs(factor - 1) > 0.08:
                speednote = f"  ·  {1 / factor:.1f}× speed"
            src = ["-ss", f"{start}", "-t", f"{take:.3f}", "-i", path]
            vf = f"setpts=PTS*{factor:.5f},fps=30,tpad=stop_mode=clone:stop_duration=1"
        with open(labelfile, "w") as f:
            f.write(label + speednote)
        sim = "SIMULATED" in label
        box = "0xB45309@0.92" if sim else "0x0B1220@0.85"
        draw = (f"drawtext=fontfile={FONT}:textfile={labelfile}:fontsize={40 if sim else 34}:fontcolor=white:"
                f"box=1:boxcolor={box}:boxborderw=18:x=56:y=h-th-72")
        part = os.path.join(tmp, f"{i:02d}.mp4")
        run("ffmpeg", "-v", "error", "-y", *src, "-i", audio,
            "-filter_complex",
            f"[0:v]{vf},scale=1920:1080,{draw},trim=duration={length:.3f}[v];"
            f"[1:a]adelay={int(LEAD * 1000)}:all=1,apad,atrim=duration={length:.3f},loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[a]",
            "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "medium", "-crf", "21",
            "-pix_fmt", "yuv420p", "-r", "30", "-c:a", "aac", "-b:a", "160k", "-ac", "2", part)
        parts.append(part)
        for a, b, text in lines:
            cues.append((clock + LEAD + a, clock + LEAD + b, text))
        clock += duration(part)

    listing = os.path.join(tmp, "list.txt")
    with open(listing, "w") as f:
        f.writelines(f"file '{p}'\n" for p in parts)
    mp4 = os.path.join(OUT, "pitch.mp4")
    run("ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", listing, "-c", "copy",
        "-movflags", "+faststart", mp4)
    with open(os.path.join(OUT, "pitch.vtt"), "w") as f:
        f.write("WEBVTT\n\n")
        for n, (a, b, text) in enumerate(cues, 1):
            f.write(f"{n}\n{ts(a)} --> {ts(b)}\n{text}\n\n")
    run("ffmpeg", "-v", "error", "-y", "-ss", "2", "-i", mp4, "-frames:v", "1", "-q:v", "3",
        os.path.join(OUT, "pitch.jpg"))
    total = duration(mp4)
    print(f"pitch.mp4 {total:.1f} s, {os.path.getsize(mp4) / 1e6:.1f} MB, {len(cues)} caption cues")
    if total > 180:
        raise SystemExit("too long: the challenge allows 3:00")


if __name__ == "__main__":
    main()
