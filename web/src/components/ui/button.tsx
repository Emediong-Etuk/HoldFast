import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 no-underline hover:no-underline",
  {
    variants: {
      variant: {
        primary: "bg-final text-ink-950 hover:bg-final-2",
        secondary: "border border-ink-500 bg-ink-800 text-fg hover:bg-ink-700",
        ghost: "text-fg-2 hover:bg-ink-800 hover:text-fg",
        soft: "border border-soft-line bg-soft-bg text-soft-2 hover:bg-[#2f2310]",
        danger: "border border-alarm-line bg-alarm-bg text-alarm hover:bg-[#3a1719]",
      },
      size: { sm: "h-8 px-3 text-sm", md: "h-10 px-4 text-sm", lg: "h-12 px-6 text-base" },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export function Button({ className, variant, size, asChild, ...props }: ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "button";
  return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
