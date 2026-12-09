import type { Evidence } from "./rpc";

/** The finality ladder. A payment sinks from the surface (PAID, soft) to bedrock (VERIFIED, SETTLED). */
export const STAGES = ["PENDING", "PAID", "BATCHED", "VIRTUALIZED", "VERIFIED", "SETTLED"] as const;
export type LadderStage = (typeof STAGES)[number];
/** Side states: the receipt vanished / block hash changed (REORGED), or no receipt after a timeout (DROPPED). */
export type SideStage = "REORGED" | "DROPPED";
export type Stage = LadderStage | SideStage;

export function stageRank(s: Stage): number {
  const i = (STAGES as readonly string[]).indexOf(s);
  return i; // side stages -> -1
}

export function atLeast(s: Stage, target: LadderStage): boolean {
  return stageRank(s) >= stageRank(target);
}

/** Snapshot of the chain's finality frontier. */
export interface ChainStatus {
  head: bigint;
  /** Latest sequenced batch (null when the source cannot see batches). */
  batch: bigint | null;
  virtualBatch: bigint | null;
  verifiedBatch: bigint | null;
  /** Highest block whose batch is verified. */
  consolidatedBlock: bigint;
  /** `finalized` tag, when fetched for cross-checking. */
  finalizedTag?: bigint | null;
  source: SourceName;
  observedAt: string;
  evidence: Evidence[];
}

export interface BlockStatus {
  block: bigint;
  batch: bigint | null;
  virtualized: boolean;
  verified: boolean;
  evidence: Evidence[];
}

export type SourceName = "cdk" | "finalized-tag" | "sim";

export interface FinalitySource {
  readonly name: SourceName;
  chainStatus(): Promise<ChainStatus>;
  blockStatus(block: bigint, chain?: ChainStatus): Promise<BlockStatus>;
}

export interface Finality {
  stage: Stage;
  txHash?: string;
  block: bigint | null;
  blockHash: string | null;
  batch: bigint | null;
  virtualBatch: bigint | null;
  verifiedBatch: bigint | null;
  consolidatedBlock: bigint | null;
  head: bigint | null;
  /** How many blocks the verified frontier must still advance to cover this block (0 once verified). */
  blocksBehind: bigint | null;
  /** Estimated seconds of that gap, from block timestamps. */
  secondsBehind: number | null;
  /** True when data was missing/inconsistent and the stage was held rather than advanced. */
  degraded: boolean;
  /** The transaction is in a block but reverted (status 0). */
  reverted: boolean;
  source: SourceName;
  observedAt: string;
  evidence: Evidence[];
}

export class FinalityTimeoutError extends Error {
  constructor(
    readonly target: Stage,
    readonly last: Finality | null,
  ) {
    super(`Timed out waiting for ${target} (last stage: ${last?.stage ?? "unknown"})`);
    this.name = "FinalityTimeoutError";
  }
}

export class FinalityReorgError extends Error {
  constructor(readonly last: Finality) {
    super(`Transaction ${last.txHash} was ${last.stage}`);
    this.name = "FinalityReorgError";
  }
}
