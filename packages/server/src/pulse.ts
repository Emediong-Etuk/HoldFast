/** "Aevum chain pulse": the real resource the agent API sells. Computed from chain, cached 5 s. */
import { erc20Abi, parseEventLogs } from "viem";
import type { Config } from "./config";
import type { Clients } from "./chain";
import { finalityNow, statsFromDb } from "./stats";
import type { DB } from "./db";

let cache: { at: number; value: unknown } | null = null;

export async function chainPulse(c: Config, cl: Clients, db: DB) {
  if (cache && Date.now() - cache.at < 5000) return cache.value;
  const now = await finalityNow(cl, db);
  const head = BigInt(now.head);
  const logs = await cl.pub.getLogs({ address: c.TUSD8_ADDRESS, fromBlock: head > 999n ? head - 999n : 0n, toBlock: head });
  const transfers = parseEventLogs({ abi: erc20Abi, logs, eventName: "Transfer" });
  const volume = transfers.reduce((a, l) => a + l.args.value, 0n);
  const gasPrice = await cl.pub.getGasPrice();
  const st = statsFromDb(db, 3600_000);
  const value = {
    network: "aevum-testnet",
    chainId: c.CHAIN_ID,
    observedAt: new Date().toISOString(),
    head: now.head,
    verifiedBlock: now.consolidatedBlock,
    softZone: { blocks: now.lagBlocks, seconds: now.lagSeconds },
    batches: { sequenced: now.batch, virtualized: now.virtualBatch, verified: now.verifiedBatch },
    timeToVerifiedSec1h: st.timeToVerifiedSec,
    tusd8Last1000Blocks: { transfers: transfers.length, volume: volume.toString(), decimals: 6 },
    gasPriceWei: gasPrice.toString(),
    finalitySource: now.source,
  };
  cache = { at: Date.now(), value };
  return value;
}
