import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

export function Card({ className, ...p }: ComponentProps<"section">) {
  return <section className={cn("rounded-2xl border border-ink-700 bg-ink-900/80 p-5 shadow-[0_1px_0_0_rgb(255_255_255/0.03)_inset] backdrop-blur", className)} {...p} />;
}
export function CardTitle({ className, ...p }: ComponentProps<"h2">) {
  return <h2 className={cn("font-display text-lg font-semibold", className)} {...p} />;
}
export function CardHint({ className, ...p }: ComponentProps<"p">) {
  return <p className={cn("text-sm text-muted", className)} {...p} />;
}
