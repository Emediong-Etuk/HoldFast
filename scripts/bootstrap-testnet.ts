/**
 * pnpm bootstrap:testnet — after deploy: fund the role wallets from the deployer/merchant and set the demo
 * merchant's policy gaslessly (merchant signs SetPolicy; the relayer submits setPolicyWithSig).
 * Keys come from the environment (or .secrets/wallets.env locally); they are never printed.
 * Caps from the brief: relayer and keeper ≤ 2 tQDAY each; demo merchant ≤ 2 tUSD8.
 */
import { resolve } from "node:path";
import { createPublicClient, createWalletClient, erc20Abi, formatEther, http, parseEther, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevumTestnet, holdfastEscrowAbi, isAnvilAccount, TUSD8_ADDRESS } from "@aevum-kit/aevum";
import { policyTypedData } from "@holdfast/quotes";
import { loadEnvFile, logTx, ROOT, RPC_URL, writeEvidence } from "./lib/env";
import { readFileSync } from "node:fs";

loadEnvFile(resolve(ROOT, ".secrets/wallets.env"));
loadEnvFile(resolve(ROOT, ".env"));
const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is not set`);
  return v as Hex;
};
const deploy = JSON.parse(readFileSync(resolve(ROOT, "evidence/deploy.json"), "utf8")) as { escrow: Hex; block: number };
const escrow = (process.env.ESCROW_ADDRESS as Hex) ?? deploy.escrow;
const merchant = privateKeyToAccount(need("DEMO_MERCHANT_PRIVATE_KEY"));
const relayer = privateKeyToAccount(need("RELAYER_PRIVATE_KEY"));
const keeper = privateKeyToAccount(need("KEEPER_PRIVATE_KEY"));
const agent = privateKeyToAccount(need("AGENT_PRIVATE_KEY"));
for (const a of [merchant, relayer, keeper, agent]) if (isAnvilAccount(a.address)) throw new Error("Refusing anvil's public keys on Aevum testnet.");

const pub = createPublicClient({ chain: aevumTestnet, transport: http(RPC_URL) });
const wm = createWalletClient({ chain: aevumTestnet, transport: http(RPC_URL), account: merchant });
const wr = createWalletClient({ chain: aevumTestnet, transport: http(RPC_URL), account: relayer });

const TARGET_GAS = { relayer: parseEther(process.env.RELAYER_TQDAY ?? "1"), keeper: parseEther(process.env.KEEPER_TQDAY ?? "0.5") };
const AGENT_TUSD8 = BigInt(process.env.AGENT_TUSD8_MICRO ?? "300000"); // 0.30 tUSD8
const steps: Array<{ name: string; txHash?: Hex; detail?: string }> = [];

async function send(name: string, p: Promise<Hex>) {
  const txHash = await p;
  const r = await pub.waitForTransactionReceipt({ hash: txHash });
  if (r.status !== "success") throw new Error(`${name} reverted: ${txHash}`);
  steps.push({ name, txHash });
  logTx(name, txHash);
  console.log(`✓ ${name}  ${txHash}`);
}

for (const [role, acct] of [["relayer", relayer], ["keeper", keeper]] as const) {
  const have = await pub.getBalance({ address: acct.address });
  const top = TARGET_GAS[role] - have;
  if (top > 0n) await send(`fund ${role} ${formatEther(top)} tQDAY`, wm.sendTransaction({ to: acct.address, value: top, type: "legacy" }));
  else steps.push({ name: `${role} already has ${formatEther(have)} tQDAY` });
}
const agentBal = await pub.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [agent.address] });
if (agentBal < AGENT_TUSD8) await send(`fund agent ${Number(AGENT_TUSD8 - agentBal) / 1e6} tUSD8`, wm.writeContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "transfer", args: [agent.address, AGENT_TUSD8 - agentBal], type: "legacy" }));

// Demo policy (Build prompt 7), signed by the merchant, submitted by the relayer: the merchant spends no gas.
const policy = { keeper: keeper.address, minHoldSeconds: 10, settleStage: 3, instantDeliveryMax: 50_000n, maxUnsettledPerPayer: 200_000n };
const current = await pub.readContract({ address: escrow, abi: holdfastEscrowAbi, functionName: "policyOf", args: [merchant.address] });
if (current.keeper.toLowerCase() !== keeper.address.toLowerCase() || current.instantDeliveryMax !== policy.instantDeliveryMax || current.minHoldSeconds !== policy.minHoldSeconds) {
  const nonce = await pub.readContract({ address: escrow, abi: holdfastEscrowAbi, functionName: "policyNonce", args: [merchant.address] });
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 1800);
  const sig = await merchant.signTypedData(policyTypedData(44005, escrow, merchant.address, policy, nonce, deadline));
  await send("setPolicyWithSig (gasless, demo merchant)", wr.writeContract({ address: escrow, abi: holdfastEscrowAbi, functionName: "setPolicyWithSig", args: [merchant.address, policy, deadline, sig], type: "legacy" }));
} else steps.push({ name: "demo policy already set" });

const bal = async (a: Hex) => ({
  tQDAY: formatEther(await pub.getBalance({ address: a })),
  tUSD8: Number(await pub.readContract({ address: TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [a] })) / 1e6,
});
const balances = { merchant: await bal(merchant.address), relayer: await bal(relayer.address), keeper: await bal(keeper.address), agent: await bal(agent.address) };
const over = Object.entries(balances).filter(([r, b]) => (r !== "merchant" && Number(b.tQDAY) > 2) || (r === "merchant" && b.tUSD8 > 2));
writeEvidence("bootstrap.json", { escrow, at: new Date().toISOString(), addresses: { merchant: merchant.address, relayer: relayer.address, keeper: keeper.address, agent: agent.address }, policy, steps, balances });
console.log(JSON.stringify(balances, null, 2));
if (over.length) console.warn(`⚠ above the hot-wallet caps: ${over.map(([r]) => r).join(", ")}. Move the excess to cold storage.`);
