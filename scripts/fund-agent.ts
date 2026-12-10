/**
 * pnpm fund:agent <tUSD8> — move tUSD8 from the demo merchant to the demo agent (Aevum testnet only).
 *
 * The /agents demo spends the agent's tUSD8 into the escrow, and nothing settles back to the merchant while
 * Aevum's verifier is stalled, so the agent runs dry while the merchant accumulates drip float. Keys come from
 * .secrets/testnet.env (gitignored) and are never printed. The transfer is logged to docs/EVIDENCE.md.
 */
import { resolve } from "node:path";
import { createPublicClient, createWalletClient, erc20Abi, http, parseUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevumTestnet } from "@aevum-kit/aevum";
import { loadEnvFile, logTx, ROOT, RPC_URL } from "./lib/env";

loadEnvFile(resolve(ROOT, ".secrets/testnet.env"));
const TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483" as const;
const MERCHANT_CAP = 2_000_000n; // the demo merchant holds at most 2 tUSD8
const amount = parseUnits(process.argv[2] ?? "", 6);
if (amount <= 0n) throw new Error("usage: pnpm fund:agent <tUSD8 amount>");
const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} missing in .secrets/testnet.env`);
  return v as `0x${string}`;
};
const merchant = privateKeyToAccount(need("DEMO_MERCHANT_PRIVATE_KEY"));
const agent = privateKeyToAccount(need("AGENT_PRIVATE_KEY")).address;

const pub = createPublicClient({ chain: aevumTestnet, transport: http(RPC_URL) });
if ((await pub.getChainId()) !== 44005) throw new Error("fund:agent runs only against Aevum testnet (44005)");
const bal = (a: `0x${string}`) => pub.readContract({ address: TUSD8, abi: erc20Abi, functionName: "balanceOf", args: [a] });
const [mBefore, aBefore] = await Promise.all([bal(merchant.address), bal(agent)]);
console.log(`merchant ${merchant.address} ${Number(mBefore) / 1e6} tUSD8 · agent ${agent} ${Number(aBefore) / 1e6} tUSD8`);
if (amount > mBefore) throw new Error("the merchant does not hold that much");

const w = createWalletClient({ account: merchant, chain: aevumTestnet, transport: http(RPC_URL) });
const hash = await w.writeContract({ address: TUSD8, abi: erc20Abi, functionName: "transfer", args: [agent, amount], type: "legacy" });
console.log(`sent ${hash}; waiting for it to mine (Aevum sometimes pauses for minutes)…`);
const r = await pub.waitForTransactionReceipt({ hash, timeout: 600_000 });
if (r.status !== "success") throw new Error(`transfer reverted: ${hash}`);
logTx(`fund agent ${Number(amount) / 1e6} tUSD8`, hash, `demo merchant → agent ${agent}, block ${r.blockNumber}`);
const [mAfter, aAfter] = await Promise.all([bal(merchant.address), bal(agent)]);
console.log(`sent ${hash} · merchant now ${Number(mAfter) / 1e6} · agent now ${Number(aAfter) / 1e6}`);
if (mAfter > MERCHANT_CAP) console.log(`note: the merchant still holds more than ${Number(MERCHANT_CAP) / 1e6} tUSD8`);
