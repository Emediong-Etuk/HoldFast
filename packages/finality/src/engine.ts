import { EvidenceRecorder, hexToBig, toQuantity, type Evidence, type RpcClient } from "./rpc";
import {
  atLeast,
  FinalityReorgError,
  FinalityTimeoutError,
  stageRank,
  type ChainStatus,
  type Finality,
  type FinalitySource,
  type LadderStage,
  type Stage,
} from "./types";

interface Seen {
  block: bigint;
  hash: string;
  maxStage: Stage;
  /** Consecutive observations that suggest a reorg (receipt gone, block missing or replaced). */
  suspect?: number;
}

interface Receipt {
  blockNumber: string;
  blockHash: string;
  status: string;
}

interface Block {
  hash: string;
  number: string;
  timestamp: string;
}

export interface EngineOptions {
  source: FinalitySource;
  /** Plain chain RPC (receipts, blocks). Usually the same client the source uses. */
  rpc: RpcClient;
  /** A submitted tx with no receipt after this long is DROPPED. Default 3 min. */
  dropAfterMs?: number;
  /**
   * Consecutive reorg-looking observations needed before REORGED is reported. Default 2.
   * Aevum's public RPC is a pool of nodes at different heights: one lagging node answers "no receipt"
   * for a fresh transaction, which is not a reorg.
   */
  reorgConfirmations?: number;
  now?: () => number;
}

/**
 * Builds the finality ladder for transactions and blocks, with evidence anyone can replay.
 *
 * Rules:
 *  - Data must positively confirm a stage before it is reported. Missing, erroring or inconsistent
 *    data never moves a stage forward: the last confirmed stage is held and `degraded` is set.
 *  - Stages are monotonic for a tracked tx, except a move to REORGED (receipt gone or the block at the
 *    first-seen height now has a different hash). A tx re-included after a reorg restarts from PAID.
 *  - A reorg must be seen by a node whose head has reached the paid block, on `reorgConfirmations`
 *    consecutive checks. A node that is simply behind never causes REORGED.
 */
export class FinalityEngine {
  private readonly source: FinalitySource;
  private readonly rpc: RpcClient;
  private readonly dropAfterMs: number;
  private readonly reorgConfirmations: number;
  private readonly now: () => number;
  private readonly seen = new Map<string, Seen>();
  private readonly submitted = new Map<string, number>();

  constructor(o: EngineOptions) {
    this.source = o.source;
    this.rpc = o.rpc;
    this.dropAfterMs = o.dropAfterMs ?? 180_000;
    this.reorgConfirmations = Math.max(1, o.reorgConfirmations ?? 2);
    this.now = o.now ?? Date.now;
  }

  get sourceName() {
    return this.source.name;
  }

  /** Tell the engine a tx was broadcast, so a missing receipt can become DROPPED after a timeout. */
  markSubmitted(txHash: string, at = this.now()) {
    this.submitted.set(txHash.toLowerCase(), at);
  }

  /** Restore first-seen (block, hash) for a tx tracked by an earlier process (keeper restart). */
  remember(txHash: string, block: bigint, hash: string, maxStage: Stage = "PAID") {
    this.seen.set(txHash.toLowerCase(), { block, hash, maxStage });
  }

  firstSeen(txHash: string): Seen | undefined {
    return this.seen.get(txHash.toLowerCase());
  }

  async chainStatus(): Promise<ChainStatus> {
    return this.source.chainStatus();
  }

  async getFinality(txHash: string): Promise<Finality> {
    const key = txHash.toLowerCase();
    const rec = new EvidenceRecorder(this.rpc);
    const observedAt = new Date(this.now()).toISOString();
    const base = (stage: Stage, extra: Partial<Finality> = {}): Finality => ({
      stage,
      txHash,
      block: null,
      blockHash: null,
      batch: null,
      virtualBatch: null,
      verifiedBatch: null,
      consolidatedBlock: null,
      head: null,
      blocksBehind: null,
      secondsBehind: null,
      degraded: false,
      reverted: false,
      source: this.source.name,
      observedAt,
      evidence: rec.evidence,
      ...extra,
    });

    let receipt: Receipt | null;
    try {
      receipt = await rec.request<Receipt | null>("eth_getTransactionReceipt", [txHash]);
    } catch {
      const prev = this.seen.get(key);
      return base(prev?.maxStage ?? "PENDING", { degraded: true });
    }

    const prev = this.seen.get(key);
    /** Count a reorg-looking observation; report REORGED only once it is confirmed by an up-to-date node. */
    const suspect = async (): Promise<Finality> => {
      const p = prev!;
      if (p.maxStage === "REORGED") return base("REORGED", { block: p.block, blockHash: p.hash });
      let head: bigint | null = null;
      try {
        head = hexToBig(await rec.request<string>("eth_blockNumber"));
      } catch {
        /* unknown: hold */
      }
      if (head === null || head < p.block) {
        // This node has not reached the block we saw: it is behind, not reorganized.
        return base(p.maxStage, { block: p.block, blockHash: p.hash, degraded: true });
      }
      p.suspect = (p.suspect ?? 0) + 1;
      if (p.suspect < this.reorgConfirmations) return base(p.maxStage, { block: p.block, blockHash: p.hash, degraded: true });
      p.maxStage = "REORGED";
      return base("REORGED", { block: p.block, blockHash: p.hash });
    };
    if (!receipt) {
      // We saw it in a block before and the receipt is gone: rolled back, or this node is behind.
      if (prev) return suspect();
      const sentAt = this.submitted.get(key);
      if (sentAt !== undefined && this.now() - sentAt > this.dropAfterMs) return base("DROPPED");
      return base("PENDING");
    }

    const block = hexToBig(receipt.blockNumber);
    if (block === null) return base(prev?.maxStage ?? "PENDING", { degraded: true });

    // Reorg check: is the block at the first-seen height still the one we saw?
    if (prev) {
      let canonAtPrev: Block | null = null;
      try {
        canonAtPrev = await rec.request<Block | null>("eth_getBlockByNumber", [toQuantity(prev.block), false]);
      } catch {
        return base(prev.maxStage, { block: prev.block, blockHash: prev.hash, degraded: true });
      }
      if (!canonAtPrev || canonAtPrev.hash.toLowerCase() !== prev.hash.toLowerCase()) {
        if (!canonAtPrev || receipt.blockHash.toLowerCase() === prev.hash.toLowerCase()) {
          // The block at that height is missing or replaced while the receipt still points at the old one.
          return suspect();
        }
        // Re-included in a new block: restart the ladder from there.
        this.seen.set(key, { block, hash: receipt.blockHash, maxStage: "PAID" });
      } else if (prev.maxStage === "REORGED" || prev.block !== block) {
        this.seen.set(key, { block, hash: receipt.blockHash, maxStage: "PAID" });
      }
      const cur = this.seen.get(key);
      if (cur) cur.suspect = 0; // a consistent observation clears any suspicion
    } else {
      this.seen.set(key, { block, hash: receipt.blockHash, maxStage: "PAID" });
    }

    const f = await this.ladderFor(block, rec, base);
    f.blockHash = receipt.blockHash;
    f.reverted = receipt.status === "0x0";
    const s = this.seen.get(key)!;
    if (stageRank(f.stage) < stageRank(s.maxStage)) {
      // Never go backwards without a proven reorg (and degraded data only ever reports PAID).
      f.stage = s.maxStage;
      f.degraded = true;
    } else if (!f.degraded) {
      s.maxStage = f.stage;
    }
    return f;
  }

  /** Ladder for a block number (no receipt, no reorg tracking). */
  async getBlockFinality(blockNumber: bigint): Promise<Finality> {
    const rec = new EvidenceRecorder(this.rpc);
    const observedAt = new Date(this.now()).toISOString();
    const base = (stage: Stage, extra: Partial<Finality> = {}): Finality => ({
      stage,
      block: blockNumber,
      blockHash: null,
      batch: null,
      virtualBatch: null,
      verifiedBatch: null,
      consolidatedBlock: null,
      head: null,
      blocksBehind: null,
      secondsBehind: null,
      degraded: false,
      reverted: false,
      source: this.source.name,
      observedAt,
      evidence: rec.evidence,
      ...extra,
    });
    let blk: Block | null;
    try {
      blk = await rec.request<Block | null>("eth_getBlockByNumber", [toQuantity(blockNumber), false]);
    } catch {
      return base("PENDING", { degraded: true });
    }
    if (!blk) return base("PENDING");
    const f = await this.ladderFor(blockNumber, rec, base, blk);
    f.blockHash = blk.hash;
    return f;
  }

  private async ladderFor(
    block: bigint,
    rec: EvidenceRecorder,
    base: (s: Stage, e?: Partial<Finality>) => Finality,
    knownBlock?: Block,
  ): Promise<Finality> {
    let chain: ChainStatus;
    try {
      chain = await this.source.chainStatus();
    } catch {
      return base("PAID", { block, degraded: true });
    }
    rec.evidence.push(...chain.evidence);
    let stage: LadderStage = "PAID";
    let batch: bigint | null = null;
    let degraded = false;
    try {
      const bs = await this.source.blockStatus(block, chain);
      rec.evidence.push(...bs.evidence);
      batch = bs.batch;
      if (bs.verified) stage = "VERIFIED";
      else if (bs.virtualized) stage = "VIRTUALIZED";
      else if (bs.batch !== null) stage = "BATCHED";
    } catch {
      degraded = true;
    }
    const blocksBehind = block > chain.consolidatedBlock ? block - chain.consolidatedBlock : 0n;
    let secondsBehind: number | null = null;
    if (blocksBehind > 0n) {
      try {
        const [b, c] = await rec.batch([
          ...(knownBlock ? [] : [{ method: "eth_getBlockByNumber", params: [toQuantity(block), false] }]),
          { method: "eth_getBlockByNumber", params: [toQuantity(chain.consolidatedBlock), false] },
        ]);
        const bt = hexToBig((knownBlock ?? (b as Block)).timestamp);
        const ct = hexToBig(((knownBlock ? b : c) as Block).timestamp);
        if (bt !== null && ct !== null) secondsBehind = Number(bt - ct);
      } catch {
        /* optional */
      }
    } else {
      secondsBehind = 0;
    }
    return base(stage, {
      block,
      batch,
      virtualBatch: chain.virtualBatch,
      verifiedBatch: chain.verifiedBatch,
      consolidatedBlock: chain.consolidatedBlock,
      head: chain.head,
      blocksBehind,
      secondsBehind,
      degraded,
    });
  }

  /** Poll until `txHash` reaches `target`. Rejects on REORGED/DROPPED (FinalityReorgError) or timeout. */
  async waitFor(
    txHash: string,
    target: LadderStage,
    o: { timeoutMs?: number; pollMs?: number; onUpdate?: (f: Finality) => void } = {},
  ): Promise<Finality> {
    const deadline = this.now() + (o.timeoutMs ?? 3_600_000);
    let last: Finality | null = null;
    for (;;) {
      last = await this.getFinality(txHash);
      o.onUpdate?.(last);
      if (last.stage === "REORGED" || last.stage === "DROPPED") throw new FinalityReorgError(last);
      if (atLeast(last.stage, target)) return last;
      if (this.now() >= deadline) throw new FinalityTimeoutError(target, last);
      await new Promise((r) => setTimeout(r, o.pollMs ?? 2000));
    }
  }
}

export type { Evidence };
