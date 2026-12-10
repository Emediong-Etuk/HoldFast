"use client";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { FinalityPill } from "./FinalityPill";
import { TourButton } from "./Tour";

const links = [
  { href: "/try", label: "Try it" },
  { href: "/monitor", label: "Monitor" },
  { href: "/agents", label: "Agents" },
  { href: "/merchant", label: "Merchant" },
  { href: "/proof", label: "Proof" },
  { href: "/docs", label: "Docs" },
];

export function Logo() {
  return (
    <span className="inline-flex items-center gap-2">
      <svg viewBox="0 0 32 32" className="size-7" aria-hidden>
        <rect width="32" height="32" rx="8" fill="#111925" />
        <path d="M9 7v18M23 7v18M9 16h14" stroke="#2dd4bf" strokeWidth="3.2" strokeLinecap="round" />
        <circle cx="16" cy="16" r="2.6" fill="#f2b13d" />
      </svg>
      <span className="font-display text-[17px] font-semibold tracking-tight text-fg">Holdfast</span>
    </span>
  );
}

export function SiteHeader() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  return (
    <header className="sticky top-0 z-40 border-b border-ink-700/80 bg-ink-950/80 backdrop-blur-md">
      <div className="shell flex h-14 items-center gap-4">
        <Link href="/" className="no-underline hover:no-underline" aria-label="Holdfast home">
          <Logo />
        </Link>
        <nav aria-label="Main" className="ml-2 hidden shrink-0 items-center gap-1 lg:flex">
          {links.map((l) => {
            const active = path.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                id={`nav-${l.href.slice(1)}`}
                aria-current={active ? "page" : undefined}
                className={cn("whitespace-nowrap rounded-md px-3 py-1.5 text-sm text-muted no-underline hover:bg-ink-800 hover:text-fg hover:no-underline", active && "bg-ink-800 text-fg")}
              >
                {l.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex min-w-0 items-center gap-2 whitespace-nowrap">
          <FinalityPill />
          <TourButton />
          <div className="hidden sm:block">
            <ConnectButton chainStatus="icon" accountStatus="avatar" showBalance={false} />
          </div>
          <button className="rounded-md p-2 text-fg-2 hover:bg-ink-800 lg:hidden" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
      </div>
      {open && (
        <nav aria-label="Mobile" className="shell flex flex-col gap-1 pb-3 lg:hidden">
          {links.map((l) => (
            <Link key={l.href} href={l.href} onClick={() => setOpen(false)} className="rounded-md px-3 py-2 text-fg-2 no-underline hover:bg-ink-800">
              {l.label}
            </Link>
          ))}
          <div className="px-3 pt-2 sm:hidden">
            <ConnectButton chainStatus="icon" accountStatus="avatar" showBalance={false} />
          </div>
        </nav>
      )}
    </header>
  );
}
