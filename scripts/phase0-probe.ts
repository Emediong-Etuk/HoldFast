/**
 * Phase 0 probe: checks the public Aevum RPC exposes what Holdfast relies on, and writes
 * evidence/phase0.json. No keys needed.   pnpm phase0
 */
import { createPublicClient, http, parseAbi, toFunctionSelector } from "viem";
import { aevumTestnet, TUSD8_ADDRESS } from "@aevum-kit/aevum";
import { RpcClient, hexToBig } from "@holdfast/finality";
import { RPC_URL, writeEvidence } from "./lib/env";

const rpc = new RpcClient({ url: RPC_URL, retries: 2 });
const pub = createPublicClient({ chain: aevumTestnet, transport: http(RPC_URL) });
const out: Record<string, unknown> = { rpc: RPC_URL, at: new Date().toISOString() };
const tryCall = async (method: string, params: unknown[] = []) => {
  try {
    return { ok: true, result: await rpc.request(method, params) };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
};

out.chainId = Number(await pub.getChainId());
const head = await pub.getBlockNumber();
const b0 = await pub.getBlock({ blockNumber: head });
const b1 = await pub.getBlock({ blockNumber: head - 600n });
out.head = head;
out.avgBlockTimeSec = Number(b0.timestamp - b1.timestamp) / 600;

const erc = parseAbi([
  "function name() view returns (string)",
  "function decimals() view returns (uint8)",
  "function version() view returns (string)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
  "function authorizationState(address,bytes32) view returns (bool)",
]);
const token: Record<string, unknown> = {};
for (const fn of ["name", "decimals", "version", "DOMAIN_SEPARATOR"] as const) {
  try {
    token[fn] = await pub.readContract({ address: TUSD8_ADDRESS, abi: erc, functionName: fn });
  } catch (e) {
    token[fn] = { error: (e as Error).message.split("\n")[0] };
  }
}
token.authorizationState = await pub
  .readContract({ address: TUSD8_ADDRESS, abi: erc, functionName: "authorizationState", args: [TUSD8_ADDRESS, `0x${"00".repeat(32)}`] })
  .then((v) => ({ exists: true, sample: v }))
  .catch((e: Error) => ({ exists: false, error: e.message.split("\n")[0] }));
// FiatTokenProxy: look for selectors in the implementation code.
const implSlot = "0x7050c9e0f4ca769c69bd3a8ef740bc37934f8e2c036e5a723fd8ee048ed3f8c3";
const implRaw = await pub.getStorageAt({ address: TUSD8_ADDRESS, slot: implSlot });
const impl = implRaw && BigInt(implRaw) !== 0n ? (`0x${implRaw.slice(-40)}` as `0x${string}`) : TUSD8_ADDRESS;
const code = (await pub.getCode({ address: impl })) ?? "0x";
const sel = (sig: string) => toFunctionSelector(sig).slice(2);
token.implementation = impl;
token.selectorsInCode = Object.fromEntries(
  [
    "receiveWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)",
    "transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)",
    "cancelAuthorization(address,bytes32,uint8,bytes32,bytes32)",
    "permit(address,address,uint256,uint256,uint8,bytes32,bytes32)",
  ].map((s) => [s, code.includes(sel(s))]),
);
out.tusd8 = token;

const zk: Record<string, unknown> = {};
for (const m of ["zkevm_batchNumber", "zkevm_virtualBatchNumber", "zkevm_verifiedBatchNumber", "zkevm_consolidatedBlockNumber"]) zk[m] = await tryCall(m);
const q = "0x" + head.toString(16);
for (const m of ["zkevm_batchNumberByBlockNumber", "zkevm_isBlockVirtualized", "zkevm_isBlockConsolidated"]) zk[m] = await tryCall(m, [q]);
out.zkevm = zk;
const tag = async (t: string) => hexToBig(((await tryCall("eth_getBlockByNumber", [t, false])) as { result?: { number?: string } }).result?.number);
const latest = await tag("latest");
const safe = await tag("safe");
const finalized = await tag("finalized");
const consolidated = hexToBig((zk.zkevm_consolidatedBlockNumber as { result?: unknown }).result);
out.tags = { latest, safe, finalized, consolidated, finalizedEqualsConsolidated: finalized === consolidated, lagBlocks: latest !== null && finalized !== null ? latest - finalized : null };

const logs = await tryCall("eth_getLogs", [{ fromBlock: "0x" + (head - 1500n).toString(16), toBlock: q, address: TUSD8_ADDRESS }]);
out.getLogs1500 = logs;
out.getLogs1000 = { ok: (await tryCall("eth_getLogs", [{ fromBlock: "0x" + (head - 999n).toString(16), toBlock: q, address: TUSD8_ADDRESS }])).ok };
out.eth_newFilter = await tryCall("eth_newFilter", [{}]);
out.batchRequests = await rpc.batch([{ method: "eth_chainId" }, { method: "eth_blockNumber" }]).then(() => true).catch(() => false);
out.gasPrice = await pub.getGasPrice();
out.x402 = "QDay docs say an x402 facilitator is live on Aevum testnet, but publish no endpoint or contract address (checked qday-wiki, Dec 2026). Holdfast settles through its own escrow.";

const cdkOk = (zk.zkevm_consolidatedBlockNumber as { ok: boolean }).ok;
out.gate = cdkOk ? "GO: zkevm_* served; finality observable" : finalized !== null && latest !== null && finalized < latest ? "GO: finalized tag lags latest" : "NO-GO";
console.log(JSON.stringify(out, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
writeEvidence("phase0.json", out);
