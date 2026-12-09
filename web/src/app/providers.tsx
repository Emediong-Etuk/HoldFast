"use client";

import "@rainbow-me/rainbowkit/styles.css";
import { RainbowKitProvider, darkTheme } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import { useState, type ReactNode } from "react";
import { WagmiProvider } from "wagmi";
import { ConfigProvider } from "@/lib/client/config";
import type { PublicConfig } from "@/lib/publicConfig";
import { chainFor, makeWagmiConfig } from "@/lib/wagmi";

const theme = darkTheme({ accentColor: "#2dd4bf", accentColorForeground: "#06090e", borderRadius: "medium" });

export function Providers({ config, children }: { config: PublicConfig | null; children: ReactNode }) {
  const [chain] = useState(() => chainFor(config?.chainId ?? 44005, config?.rpcUrl ?? "https://rpc-test.qday.info"));
  const [wagmi] = useState(() => makeWagmiConfig(chain));
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } }));
  return (
    <ConfigProvider value={config}>
      <WagmiProvider config={wagmi}>
        <QueryClientProvider client={qc}>
          <RainbowKitProvider initialChain={chain} locale="en-US" theme={theme} appInfo={{ appName: "Holdfast" }}>
            <MotionConfig reducedMotion="user">{children}</MotionConfig>
          </RainbowKitProvider>
        </QueryClientProvider>
      </WagmiProvider>
    </ConfigProvider>
  );
}
