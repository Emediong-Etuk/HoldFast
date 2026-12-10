/**
 * pnpm block-time — Aevum's average block time over recent windows, read from block timestamps.
 * Writes evidence/blocktime-<ts>.json with every block read, so the README's block-time numbers can be re-checked.
 */
import { createPublicClient, http } from "viem";
import { aevumTestnet } from "@aevum-kit/aevum";
import { RPC_URL, writeEvidence } from "./lib/env";

const pub = createPublicClient({ chain: aevumTestnet, transport: http(RPC_URL) });
const head = await pub.getBlock({ blockTag: "latest" });
const windows = [1_000n, 10_000n];
const reads = [{ number: head.number.toString(), timestamp: Number(head.timestamp) }];
const out: Record<string, number> = {};
for (const w of windows) {
  const b = await pub.getBlock({ blockNumber: head.number - w });
  reads.push({ number: b.number.toString(), timestamp: Number(b.timestamp) });
  out[`last${w}Blocks`] = Number(head.timestamp - b.timestamp) / Number(w);
}
const file = writeEvidence(`blocktime-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, {
  at: new Date().toISOString(), rpc: RPC_URL, method: "eth_getBlockByNumber", headTimestampUtc: new Date(Number(head.timestamp) * 1000).toISOString(), averageSeconds: out, reads,
});
console.log(out, "→", file);
