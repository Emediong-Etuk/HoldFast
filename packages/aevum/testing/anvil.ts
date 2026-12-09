/**
 * Test harness: start anvil (Shanghai) on a free port and deploy MockUSD8 + HoldfastEscrow from
 * contracts/out. Node-only; never imported by the web bundle.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  defineChain,
  http,
  type Abi,
  type Address,
  type Hex,
  type Chain,
  type Transport,
  type WalletClient,
  type PublicClient,
  type TestClient,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(here, "../../..");

export function artifact(name: string, file = `${name}.sol`): { abi: Abi; bytecode: Hex } {
  const a = JSON.parse(readFileSync(resolve(ROOT, "contracts/out", file, `${name}.json`), "utf8"));
  return { abi: a.abi, bytecode: a.bytecode.object };
}

export async function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => res(p));
    });
    s.on("error", rej);
  });
}

/** anvil's public dev keys (local chains only). */
export const ANVIL_KEYS: Hex[] = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
  "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
];

export interface Anvil {
  url: string;
  port: number;
  chainId: number;
  proc: ChildProcess;
  stop(): Promise<void>;
}

export async function startAnvil(o: { chainId?: number; blockTime?: number; forkUrl?: string } = {}): Promise<Anvil> {
  const port = await freePort();
  const chainId = o.chainId ?? 31337;
  const args = ["--port", String(port), "--hardfork", "shanghai", "--chain-id", String(chainId), "--silent"];
  if (o.blockTime) args.push("--block-time", String(o.blockTime));
  if (o.forkUrl) args.push("--fork-url", o.forkUrl);
  const proc = spawn("anvil", args, { stdio: "ignore" });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) });
      if (r.ok) break;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return {
    url,
    port,
    chainId,
    proc,
    stop: () =>
      new Promise<void>((res) => {
        if (proc.exitCode !== null) return res();
        proc.once("exit", () => res());
        proc.kill("SIGTERM");
      }),
  };
}

export function localChain(url: string, chainId: number) {
  return defineChain({
    id: chainId,
    name: `anvil-${chainId}`,
    nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [url] } },
  });
}

export interface Deployed {
  anvil: Anvil;
  chain: ReturnType<typeof localChain>;
  pub: PublicClient<Transport, Chain>;
  test: TestClient;
  deployer: PrivateKeyAccount;
  token: Address;
  escrow: Address;
  wallet(account: PrivateKeyAccount): WalletClient<Transport, Chain, PrivateKeyAccount>;
  mint(to: Address, amount: bigint): Promise<void>;
}

/** Start anvil and deploy MockUSD8 + HoldfastEscrow. */
export async function deployLocal(o: { chainId?: number; anvil?: Anvil } = {}): Promise<Deployed> {
  const anvil = o.anvil ?? (await startAnvil({ chainId: o.chainId }));
  const chain = localChain(anvil.url, anvil.chainId);
  const transport = http(anvil.url);
  const pub = createPublicClient({ chain, transport }) as PublicClient<Transport, Chain>;
  const test = createTestClient({ chain, transport, mode: "anvil" }) as unknown as TestClient;
  const deployer = privateKeyToAccount(ANVIL_KEYS[0]);
  const wallet = (account: PrivateKeyAccount) => createWalletClient({ chain, transport, account }) as WalletClient<Transport, Chain, PrivateKeyAccount>;
  const w = wallet(deployer);
  const mock = artifact("MockUSD8");
  const esc = artifact("HoldfastEscrow");
  const h1 = await w.deployContract({ abi: mock.abi, bytecode: mock.bytecode, type: "legacy" });
  const token = (await pub.waitForTransactionReceipt({ hash: h1 })).contractAddress!;
  const h2 = await w.deployContract({ abi: esc.abi, bytecode: esc.bytecode, args: [token], type: "legacy" });
  const escrow = (await pub.waitForTransactionReceipt({ hash: h2 })).contractAddress!;
  const mint = async (to: Address, amount: bigint) => {
    const h = await w.writeContract({ address: token, abi: mock.abi, functionName: "mint", args: [to, amount], type: "legacy" });
    await pub.waitForTransactionReceipt({ hash: h });
  };
  return { anvil, chain, pub, test, deployer, token, escrow, wallet, mint };
}
