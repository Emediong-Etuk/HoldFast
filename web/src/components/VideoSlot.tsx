"use client";
import { ExternalLink, PlayCircle } from "lucide-react";
import { useEffect, useState } from "react";

/**
 * Plays a self-hosted MP4 from /public/videos (poster .jpg and English captions .vtt beside it).
 * If the file is not published, it links to `fallbackUrl` (e.g. YouTube) instead of embedding it,
 * so no third-party frame loads until the visitor clicks. Otherwise it shows an honest placeholder.
 */
export function VideoSlot({ src, title, fallbackUrl }: { src: string; title: string; fallbackUrl?: string }) {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    fetch(src, { method: "HEAD" }).then((r) => setOk(r.ok)).catch(() => setOk(false));
  }, [src]);
  return (
    <figure className="overflow-hidden rounded-2xl border border-ink-700 bg-ink-900">
      {ok ? (
        <video controls preload="metadata" className="aspect-video w-full bg-ink-950" poster={src.replace(/\.mp4$/, ".jpg")}>
          <source src={src} type="video/mp4" />
          {/* Captions are burned into the picture; the track stays for players and tools that read it, off by default. */}
          <track kind="captions" src={src.replace(/\.mp4$/, ".vtt")} srcLang="en" label="English" />
        </video>
      ) : (
        <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 text-muted">
          <PlayCircle className="size-10" />
          {ok === null ? (
            <span className="text-sm">Loading video…</span>
          ) : fallbackUrl ? (
            <a className="link inline-flex items-center gap-1 text-sm" href={fallbackUrl} target="_blank" rel="noopener noreferrer">
              Watch “{title}” <ExternalLink className="size-3.5" aria-hidden />
            </a>
          ) : (
            <span className="text-sm">Video coming soon. Try the live demo instead.</span>
          )}
        </div>
      )}
      <figcaption className="border-t border-ink-700 px-4 py-2 text-xs text-muted">{title}</figcaption>
    </figure>
  );
}

export const PITCH_VIDEO = { src: "/videos/pitch.mp4", title: "Pitch: paid when it's paid, settled when it's final (≤ 3 min)", fallbackUrl: process.env.NEXT_PUBLIC_PITCH_VIDEO_URL || undefined };
export const TECH_VIDEO = { src: "/videos/tech.mp4", title: "Technical walkthrough: architecture, transactions, tests (≤ 3 min)", fallbackUrl: process.env.NEXT_PUBLIC_TECH_VIDEO_URL || undefined };
