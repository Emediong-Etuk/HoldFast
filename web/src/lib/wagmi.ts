import { connectorsForWallets } from "@rainbow-me/rainbowkit";
// No vendor SDK connectors (MetaMask SDK, Coinbase SDK): they ship their own telemetry, and Holdfast
// has no analytics. MetaMask, Rabby and every other extension connect through the injected (EIP-6963)
// connector; phones connect through WalletConnect.
import { injectedWallet, rabbyWallet, walletConnectWallet } from "@rainbow-me/rainbowkit/wallets";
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
          { groupName: "Popular", wallets: [injectedWallet, rabbyWallet, walletConnectWallet] },
        ]
      : [{ groupName: "Browser wallet", wallets: [injectedWallet] }],
    { appName: "Holdfast", projectId: walletConnectProjectId ?? "not-set" },
  );
  return createConfig({ chains: [chain], connectors, transports: { [chain.id]: http() }, ssr: true });
}
