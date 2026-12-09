/** The demo merchant's digital goods, produced at delivery time from real chain data. */
import type { Address } from "viem";
import type { Config } from "./config";
import type { Clients } from "./chain";
import type { DB } from "./db";
import { chainPulse } from "./pulse";
import { loadSamples } from "./stats";
import type { Product } from "./demo";

export function datasetCsv(db: DB, sinceMs = Date.now() - 7 * 86400_000): { rows: number; csv: string } {
  const rows = loadSamples(db, sinceMs);
  const header = "t,head,batch,virtual_batch,verified_batch,consolidated_block,lag_blocks,lag_seconds";
  const lines = rows.map((s) => [s.t, s.head, s.batch, s.virtualBatch, s.verifiedBatch, s.consolidatedBlock, s.head - s.consolidatedBlock, s.headTs - s.consolidatedTs].join(","));
  return { rows: rows.length, csv: [header, ...lines].join("\n") };
}

export async function goodFor(c: Config, cl: Clients, db: DB, product: Product["id"], token: string, payer: Address) {
  if (product === "pulse") return { kind: "pulse", report: await chainPulse(c, cl, db), token };
  if (product === "license") return { kind: "license", licenseKey: token, product: "Holdfast Pro (demo)", holder: payer };
  return { kind: "dataset", ...datasetCsv(db), token };
}
