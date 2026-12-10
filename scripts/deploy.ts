/**
 * pnpm deploy:aevum — deploy HoldfastEscrow to Aevum testnet with Foundry's encrypted keystore.
 * No key ever touches a file or shell history: forge reads the keystore `holdfast-deployer`
 * (cast wallet import) and the password from KEYSTORE_PASSWORD_FILE (default .secrets/keystore.pass).
 * Writes evidence/deploy.json and appends the tx to docs/EVIDENCE.md.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createPublicClient, formatEther, http, type Hex } from "viem";
import { aevumTestnet } from "@aevum-kit/aevum";
import { commitSha, logTx, ROOT, RPC_URL, writeEvidence } from "./lib/env";
import { compareRuntime } from "./lib/bytecode";

const TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483";
const ACCOUNT = process.env.DEPLOY_ACCOUNT ?? "holdfast-deployer";
const PASS = process.env.KEYSTORE_PASSWORD_FILE ?? resolve(ROOT, ".secrets/keystore.pass");
const pub = createPublicClient({ chain: aevumTestnet, transport: http(RPC_URL) });

const chainId = await pub.getChainId();
if (chainId !== 44005) throw new Error(`RPC ${RPC_URL} is chain ${chainId}, not Aevum testnet (44005).`);
if (!existsSync(PASS)) throw new Error(`Keystore password file not found: ${PASS}`);
const deployer = execFileSync("cast", ["wallet", "address", "--account", ACCOUNT, "--password-file", PASS]).toString().trim() as Hex;
const bal = await pub.getBalance({ address: deployer });
console.log(`deployer ${deployer}  balance ${formatEther(bal)} tQDAY`);
if (bal < 20_000_000_000_000_000n) throw new Error(`Deployer needs at least 0.02 tQDAY for gas. Fund ${deployer} from the QDay faucet.`);

console.log("building + deploying (legacy tx, Shanghai)…");
execFileSync("forge", ["build"], { cwd: resolve(ROOT, "contracts"), stdio: "inherit" });
// `forge create`, not `forge script`: the public RPC load-balances nodes at different heights, and forge
// script's state fork asks one node for a block another node reported ("block … not found").
// `forge create` only estimates gas at "latest" and sends one legacy transaction.
const createOut = execFileSync(
  "forge",
  ["create", "src/HoldfastEscrow.sol:HoldfastEscrow", "--rpc-url", RPC_URL, "--broadcast", "--legacy", "--account", ACCOUNT, "--password-file", PASS, "--json", "--constructor-args", TUSD8],
  { cwd: resolve(ROOT, "contracts") },
).toString();
const created = JSON.parse(createOut.slice(createOut.indexOf("{"))) as { deployer: Hex; deployedTo: Hex; transactionHash: Hex };
const tx = { hash: created.transactionHash };
const receipt = await pub.waitForTransactionReceipt({ hash: tx.hash, timeout: 180_000 });
if (receipt.status !== "success") throw new Error(`Deploy tx reverted: ${tx.hash}`);
const escrow = receipt.contractAddress!;
const code = (await pub.getCode({ address: escrow }))!;
const cmp = compareRuntime(code);
const token = (await pub.readContract({ address: escrow, abi: [{ type: "function", name: "token", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] }] as const, functionName: "token" }).catch(() => null)) as Hex | null;
const out = {
  chainId,
  escrow,
  token,
  txHash: tx.hash,
  block: Number(receipt.blockNumber),
  deployer,
  gasUsed: receipt.gasUsed.toString(),
  commit: commitSha(),
  compiler: cmp.compiler,
  bytecodeMatches: cmp.matches,
  bytecodeCheck: cmp.reason,
  deployedAt: new Date().toISOString(),
  explorer: `https://explorer-test.qday.info/address/${escrow}`,
};
writeEvidence("deploy.json", out);
logTx("deploy HoldfastEscrow", tx.hash, `escrow ${escrow}, block ${receipt.blockNumber}`);
console.log(JSON.stringify(out, null, 2));
console.log(`\nSet in your host's secret store:\n  ESCROW_ADDRESS=${escrow}\n  ESCROW_DEPLOY_BLOCK=${receipt.blockNumber}`);
if (!cmp.matches) process.exit(2);
