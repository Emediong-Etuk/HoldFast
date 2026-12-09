import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import { injectedWallet, metaMaskWallet, rabbyWallet, walletConnectWallet } from "@rainbow-me/rainbowkit/wallets";
import { defineChain, type Chain } from "viem";
import { createConfig, http } from "wagmi";
import { aevumTestnet, localAnvil } from "@aevum-kit/aevum";

export const walletConnectProjectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || undefined;

export function chainFor(chainId: number, rpcUrl: string): Chain {
  const base = chainId === 44005 ? aevumTestnet : chainId === 31337 ? localAnvil : defineChain({ ...localAnvil, id: chainId, name: `Chain ${chainId}` });
  return { ...base, rpcUrls: { default: { http: [rpcUrl] } } };
}

export function makeWagmiConfig(chain: Chain) {
  const connectors = connectorsForWallets(
    walletConnectProjectId
      ? [
          { groupName: "Popular", wallets: [metaMaskWallet, rabbyWallet, walletConnectWallet] },
          { groupName: "More", wallets: [injectedWallet] },
        ]
      : [{ groupName: "Browser wallet", wallets: [injectedWallet] }],
    { appName: "Holdfast", projectId: walletConnectProjectId ?? "not-set" },
  );
  return createConfig({ chains: [chain], connectors, transports: { [chain.id]: http() }, ssr: true });
}
