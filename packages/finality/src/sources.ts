import { EvidenceRecorder, hexToBig, toQuantity, type RpcClient, type Evidence } from "./rpc";
import type { BlockStatus, ChainStatus, FinalitySource, SourceName } from "./types";

function need(v: bigint | null, what: string): bigint {
  if (v === null) throw new Error(`finality source returned no value for ${what}`);
  return v;
}

function blockNumberOf(x: unknown): bigint | null {
  if (x && typeof x === "object" && "number" in x) return hexToBig((x as { number: unknown }).number);
  return null;
}

/**
 * Polygon CDK finality over QDay's `zkevm_*` methods.
 * Verified = `zkevm_isBlockConsolidated(b)` AND `b <= zkevm_consolidatedBlockNumber` AND (when the
 * `finalized` tag is served) `b <= finalized`. Every signal must agree before VERIFIED is reported.
 */
export class CdkRpcSource implements FinalitySource {
  readonly name: SourceName;
  constructor(
    private readonly rpc: RpcClient,
    name: SourceName = "cdk",
  ) {
    this.name = name;
  }

  async chainStatus(): Promise<ChainStatus> {
    const rec = new EvidenceRecorder(this.rpc);
    const r = await rec.batch([
      { method: "eth_blockNumber" },
      { method: "zkevm_batchNumber" },
      { method: "zkevm_virtualBatchNumber" },
      { method: "zkevm_verifiedBatchNumber" },
      { method: "zkevm_consolidatedBlockNumber" },
      { method: "eth_getBlockByNumber", params: ["finalized", false] },
    ]);
    const head = need(hexToBig(r[0]), "eth_blockNumber");
    const batch = need(hexToBig(r[1]), "zkevm_batchNumber");
    const virtualBatch = need(hexToBig(r[2]), "zkevm_virtualBatchNumber");
    const verifiedBatch = need(hexToBig(r[3]), "zkevm_verifiedBatchNumber");
    const consolidated = need(hexToBig(r[4]), "zkevm_consolidatedBlockNumber");
    const finalizedTag = blockNumberOf(r[5]);
    if (verifiedBatch > virtualBatch || virtualBatch > batch || consolidated > head) {
      throw new Error("finality source returned inconsistent frontier (verified > virtual > sequenced, or consolidated > head)");
    }
    // Conservative cross-check: never claim more than both signals agree on.
    const consolidatedBlock = finalizedTag !== null && finalizedTag < consolidated ? finalizedTag : consolidated;
    return {
      head,
      batch,
      virtualBatch,
      verifiedBatch,
      consolidatedBlock,
      finalizedTag,
      source: this.name,
      observedAt: new Date().toISOString(),
      evidence: rec.evidence,
    };
  }

  async blockStatus(block: bigint, chain?: ChainStatus): Promise<BlockStatus> {
    const rec = new EvidenceRecorder(this.rpc);
    const q = toQuantity(block);
    const r = await rec.batch([
      { method: "zkevm_batchNumberByBlockNumber", params: [q] },
      { method: "zkevm_isBlockVirtualized", params: [q] },
      { method: "zkevm_isBlockConsolidated", params: [q] },
    ]);
    if (typeof r[1] !== "boolean" || typeof r[2] !== "boolean") {
      throw new Error("finality source returned a non-boolean block status");
    }
    const batch = hexToBig(r[0]);
    const frontierOk = chain ? block <= chain.consolidatedBlock : true;
    const verified = r[2] === true && frontierOk;
    const virtualized = r[1] === true || verified;
    return { block, batch, virtualized, verified, evidence: rec.evidence };
  }
}

/**
 * Fallback when `zkevm_*` is not served: the standard `safe` / `finalized` block tags.
 * On Aevum (Phase 0) both equal `zkevm_consolidatedBlockNumber`. This source has no batch numbers,
 * so it jumps PAID → VERIFIED (VIRTUALIZED when `safe` runs ahead of `finalized`).
 */
export class FinalizedTagSource implements FinalitySource {
  readonly name: SourceName = "finalized-tag";
  constructor(private readonly rpc: RpcClient) {}

  async chainStatus(): Promise<ChainStatus> {
    const rec = new EvidenceRecorder(this.rpc);
    const r = await rec.batch([
      { method: "eth_blockNumber" },
      { method: "eth_getBlockByNumber", params: ["safe", false] },
      { method: "eth_getBlockByNumber", params: ["finalized", false] },
    ]);
    const head = need(hexToBig(r[0]), "eth_blockNumber");
    const finalized = need(blockNumberOf(r[2]), "finalized tag");
    if (finalized > head) throw new Error("finalized tag ahead of head");
    return {
      head,
      batch: null,
      virtualBatch: null,
      verifiedBatch: null,
      consolidatedBlock: finalized,
      finalizedTag: finalized,
      source: this.name,
      observedAt: new Date().toISOString(),
      evidence: rec.evidence,
    };
  }

  async blockStatus(block: bigint, chain?: ChainStatus): Promise<BlockStatus> {
    const rec = new EvidenceRecorder(this.rpc);
    const r = await rec.batch([
      { method: "eth_getBlockByNumber", params: ["safe", false] },
      { method: "eth_getBlockByNumber", params: ["finalized", false] },
    ]);
    const safe = need(blockNumberOf(r[0]), "safe tag");
    const fin = need(blockNumberOf(r[1]), "finalized tag");
    const frontier = chain ? (chain.consolidatedBlock < fin ? chain.consolidatedBlock : fin) : fin;
    const verified = block <= frontier;
    return { block, batch: null, virtualized: verified || block <= safe, verified, evidence: rec.evidence };
  }
}

export interface SimState {
  head: bigint;
  virtualizedBlock: bigint;
  verifiedBlock: bigint;
  blocksPerBatch: bigint;
  /** 0..1 probability that a call throws. */
  errorRate: number;
  /** 0..1 probability that a call returns nulls / garbage. */
  garbageRate: number;
}

/**
 * In-memory, fully controllable source for unit tests and the local demo. (The AevumSim JSON-RPC
 * proxy in `sim/` serves the same semantics over HTTP, so CdkRpcSource works against it too.)
 */
export class SimSource implements FinalitySource {
  readonly name: SourceName = "sim";
  state: SimState;
  constructor(init: Partial<SimState> = {}, private readonly rand: () => number = Math.random) {
    this.state = {
      head: 100n,
      virtualizedBlock: 0n,
      verifiedBlock: 0n,
      blocksPerBatch: 10n,
      errorRate: 0,
      garbageRate: 0,
      ...init,
    };
  }
  set(p: Partial<SimState>) {
    this.state = { ...this.state, ...p };
  }
  private batchOf(b: bigint) {
    return b / this.state.blocksPerBatch;
  }
  private fault(): "error" | "garbage" | null {
    const x = this.rand();
    if (x < this.state.errorRate) return "error";
    if (x < this.state.errorRate + this.state.garbageRate) return "garbage";
    return null;
  }
  private ev(method: string, params: unknown[], result: unknown): Evidence {
    return { method, params, result, at: new Date().toISOString() };
  }
  async chainStatus(): Promise<ChainStatus> {
    const f = this.fault();
    if (f === "error") throw new Error("sim: injected RPC error");
    if (f === "garbage") throw new Error("finality source returned no value for zkevm_consolidatedBlockNumber");
    const s = this.state;
    return {
      head: s.head,
      batch: this.batchOf(s.head),
      virtualBatch: this.batchOf(s.virtualizedBlock),
      verifiedBatch: this.batchOf(s.verifiedBlock),
      consolidatedBlock: s.verifiedBlock,
      finalizedTag: s.verifiedBlock,
      source: this.name,
      observedAt: new Date().toISOString(),
      evidence: [this.ev("zkevm_consolidatedBlockNumber", [], toQuantity(s.verifiedBlock))],
    };
  }
  async blockStatus(block: bigint): Promise<BlockStatus> {
    const f = this.fault();
    if (f === "error") throw new Error("sim: injected RPC error");
    if (f === "garbage") throw new Error("finality source returned a non-boolean block status");
    const s = this.state;
    const verified = block <= s.verifiedBlock;
    return {
      block,
      batch: block <= s.head ? this.batchOf(block) : null,
      virtualized: verified || block <= s.virtualizedBlock,
      verified,
      evidence: [this.ev("zkevm_isBlockConsolidated", [toQuantity(block)], verified)],
    };
  }
}

/** Probe the RPC and pick the best source: CDK `zkevm_*` if served, else a lagging `finalized` tag. */
export async function detectSource(rpc: RpcClient): Promise<FinalitySource> {
  try {
    const c = await rpc.request("zkevm_consolidatedBlockNumber");
    if (hexToBig(c) !== null) return new CdkRpcSource(rpc);
  } catch {
    /* fall through */
  }
  const [latest, fin] = await rpc.batch([
    { method: "eth_blockNumber" },
    { method: "eth_getBlockByNumber", params: ["finalized", false] },
  ]);
  const l = hexToBig(latest);
  const f = blockNumberOf(fin);
  if (l !== null && f !== null) return new FinalizedTagSource(rpc);
  throw new Error("Finality is not observable on this RPC (no zkevm_* and no finalized tag)");
}

export function createSource(name: SourceName, rpc: RpcClient): FinalitySource {
  if (name === "finalized-tag") return new FinalizedTagSource(rpc);
  // The AevumSim proxy speaks zkevm_*, so "sim" over HTTP is a CDK source labelled "sim".
  if (name === "sim") return new CdkRpcSource(rpc, "sim");
  return new CdkRpcSource(rpc);
}
