"use client";
import { PlayCircle } from "lucide-react";
import { useEffect, useState } from "react";

/** Shows the recorded demo if it has been published to /public/media; otherwise an honest placeholder. */
export function VideoSlot({ src, title }: { src: string; title: string }) {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    fetch(src, { method: "HEAD" }).then((r) => setOk(r.ok)).catch(() => setOk(false));
  }, [src]);
  return (
    <figure className="overflow-hidden rounded-2xl border border-ink-700 bg-ink-900">
      {ok ? (
        <video controls preload="metadata" className="aspect-video w-full bg-ink-950" poster={src.replace(/\.mp4$/, ".jpg")}>
          <source src={src} type="video/mp4" />
          <track kind="captions" src={src.replace(/\.mp4$/, ".vtt")} srcLang="en" label="English" default />
        </video>
      ) : (
        <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 text-muted">
          <PlayCircle className="size-10" />
          <span className="text-sm">{ok === null ? "Loading video…" : "Video coming soon — try the live demo instead."}</span>
        </div>
      )}
      <figcaption className="border-t border-ink-700 px-4 py-2 text-xs text-muted">{title}</figcaption>
    </figure>
  );
}
