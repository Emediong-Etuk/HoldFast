import "@fontsource-variable/space-grotesk";
import "@fontsource-variable/inter-tight";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";
import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { ChainHaltBanner } from "@/components/ChainHaltBanner";
import { SiteFooter } from "@/components/SiteFooter";
import { publicConfig } from "@/lib/publicConfig";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: { default: "Holdfast — stablecoin checkout that knows the difference between paid and settled", template: "%s · Holdfast" },
  description:
    "tUSD8 checkout and agent payments on QDay Aevum. Paid is non-custodial escrow at the first block; Settled is released to the merchant only after validators verify the batch.",
  metadataBase: new URL(process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || "http://localhost:3000"),
  openGraph: { title: "Holdfast", description: "Paid ≠ Settled. Stablecoin checkout on QDay Aevum with honest finality.", type: "website" },
  icons: { icon: "/icon.svg" },
};
export const viewport: Viewport = { themeColor: "#06090e", colorScheme: "dark" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  await headers(); // per-request rendering, so Next applies the CSP nonce to its scripts
  const cfg = publicConfig();
  return (
    <html lang="en">
      <body className="min-h-dvh">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-ink-800 focus:px-4 focus:py-2">
          Skip to content
        </a>
        <Providers config={cfg}>
          <SiteHeader />
          <main id="main" className="pb-24">
            {cfg && <ChainHaltBanner />}
            {!cfg && (
              <div className="shell mt-6 rounded-xl border border-soft-line bg-soft-bg p-4 text-sm text-soft-2" role="status">
                This Holdfast server is not configured yet (no escrow address). Live data is unavailable; see <code>.env.example</code>.
              </div>
            )}
            {children}
          </main>
          <SiteFooter />
        </Providers>
      </body>
    </html>
  );
}
