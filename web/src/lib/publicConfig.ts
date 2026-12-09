import "server-only";
import { config } from "@holdfast/server";

export interface PublicConfig {
  chainId: number;
  rpcUrl: string;
  escrow: `0x${string}`;
  token: `0x${string}`;
  explorer: string;
  demoMerchant: `0x${string}` | null;
  keeper: `0x${string}` | null;
  relayer: boolean;
  agent: `0x${string}` | null;
  repo: string;
}

/** Only public values. Keys stay on the server. Null when the server is not configured yet. */
export function publicConfig(): PublicConfig | null {
  try {
    const c = config();
    return {
      chainId: c.CHAIN_ID,
      rpcUrl: process.env.NEXT_PUBLIC_AEVUM_RPC_URL ?? c.AEVUM_RPC_URL,
      escrow: c.ESCROW_ADDRESS,
      token: c.TUSD8_ADDRESS,
      explorer: c.EXPLORER_URL,
      demoMerchant: c.demoMerchantAddress ?? null,
      keeper: c.keeperAddress ?? null,
      relayer: Boolean(c.relayerAddress),
      agent: c.agentAddress ?? null,
      repo: process.env.NEXT_PUBLIC_REPO_URL ?? "https://github.com/emediong-etuk/holdfast",
    };
  } catch {
    return null;
  }
}
