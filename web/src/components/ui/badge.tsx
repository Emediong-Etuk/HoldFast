import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

const badge = cva("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-wider", {
  variants: {
    tone: {
      neutral: "border-ink-600 bg-ink-800 text-fg-2",
      soft: "border-soft-line bg-soft-bg text-soft-2",
      final: "border-final-line bg-final-bg text-final-2",
      alarm: "border-alarm-line bg-alarm-bg text-alarm",
    },
  },
  defaultVariants: { tone: "neutral" },
});

export function Badge({ className, tone, ...p }: ComponentProps<"span"> & VariantProps<typeof badge>) {
  return <span className={cn(badge({ tone }), className)} {...p} />;
}
