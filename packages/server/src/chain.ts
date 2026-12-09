/** Chain clients and the finality engine, built once from config. */
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  type Account,
  type Address,
  type Chain,
  type PublicClient,
  type WalletClient,
  type Transport,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevumTestnet } from "@aevum-kit/aevum";
import { FinalityEngine, RpcClient, createSource, detectSource, type FinalitySource } from "@holdfast/finality";
import { config, type Config } from "./config";

export function chainFor(c: Config): Chain {
  if (c.CHAIN_ID === aevumTestnet.id && c.AEVUM_RPC_URL === aevumTestnet.rpcUrls.default.http[0]) return aevumTestnet;
  return defineChain({
    ...aevumTestnet,
    id: c.CHAIN_ID,
    name: c.CHAIN_ID === 44005 ? aevumTestnet.name : `Aevum local (${c.CHAIN_ID})`,
    rpcUrls: { default: { http: [c.AEVUM_RPC_URL] } },
    contracts: c.CHAIN_ID === 44005 ? aevumTestnet.contracts : undefined,
  });
}

export interface Clients {
  chain: Chain;
  pub: PublicClient<Transport, Chain>;
  rpc: RpcClient;
  engine: FinalityEngine;
  source: FinalitySource;
  relayer?: WalletClient<Transport, Chain, Account>;
  keeper?: WalletClient<Transport, Chain, Account>;
  merchant?: WalletClient<Transport, Chain, Account>;
  agent?: WalletClient<Transport, Chain, Account>;
}

let cached: Promise<Clients> | null = null;

export async function buildClients(c: Config): Promise<Clients> {
  const chain = chainFor(c);
  const transport = http(c.AEVUM_RPC_URL, { batch: { wait: 10 }, retryCount: 3, timeout: 15_000 });
  const pub = createPublicClient({ chain, transport }) as PublicClient<Transport, Chain>;
  const rpc = new RpcClient({ url: c.AEVUM_RPC_URL });
  const source = c.FINALITY_SOURCE === "auto" ? await detectSource(rpc) : createSource(c.FINALITY_SOURCE, rpc);
  const engine = new FinalityEngine({ source, rpc });
  const wallet = (k?: `0x${string}`) =>
    k ? createWalletClient({ chain, transport, account: privateKeyToAccount(k) }) : undefined;
  return {
    chain,
    pub,
    rpc,
    engine,
    source,
    relayer: wallet(c.RELAYER_PRIVATE_KEY),
    keeper: wallet(c.KEEPER_PRIVATE_KEY),
    merchant: wallet(c.DEMO_MERCHANT_PRIVATE_KEY),
    agent: wallet(c.AGENT_PRIVATE_KEY),
  };
}

export function clients(): Promise<Clients> {
  if (!cached) {
    cached = buildClients(config()).catch((e) => {
      cached = null;
      throw e;
    });
  }
  return cached;
}
/** Tests only. */
export function setClients(c: Clients | null) {
  cached = c ? Promise.resolve(c) : null;
}

export const explorerTx = (c: Config, h: string) => `${c.EXPLORER_URL}/tx/${h}`;
export const explorerAddress = (c: Config, a: Address) => `${c.EXPLORER_URL}/address/${a}`;
