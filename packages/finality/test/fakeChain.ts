import type { FetchLike } from "../src/rpc";

/** A tiny in-memory JSON-RPC chain: blocks with hashes/timestamps, receipts, zkevm_* frontier. */
export class FakeChain {
  blocks = new Map<number, { hash: string; timestamp: number }>();
  receipts = new Map<string, { blockNumber: number; blockHash: string; status: string }>();
  head = 0;
  virtualized = 0;
  verified = 0;
  blocksPerBatch = 10;
  failNext = 0;
  calls: string[] = [];

  mine(n = 1) {
    for (let i = 0; i < n; i++) {
      this.head++;
      this.blocks.set(this.head, { hash: `0x${this.head.toString(16).padStart(64, "a")}`, timestamp: 1_000_000 + this.head });
    }
  }
  include(tx: string, status = "0x1") {
    this.mine();
    this.receipts.set(tx, { blockNumber: this.head, blockHash: this.blocks.get(this.head)!.hash, status });
  }
  /** Replace blocks above `to` with new hashes; drop receipts in them. */
  rollback(to: number) {
    for (const [tx, r] of this.receipts) if (r.blockNumber > to) this.receipts.delete(tx);
    for (let b = to + 1; b <= this.head; b++) this.blocks.delete(b);
    this.head = to;
    if (this.verified > to) throw new Error("cannot roll back verified blocks");
    if (this.virtualized > to) this.virtualized = to;
  }
  remine(n: number) {
    for (let i = 0; i < n; i++) {
      this.head++;
      this.blocks.set(this.head, { hash: `0x${this.head.toString(16).padStart(64, "b")}`, timestamp: 1_000_000 + this.head });
    }
  }
  private q = (n: number) => "0x" + n.toString(16);
  private blockObj = (n: number) => {
    const b = this.blocks.get(n);
    return b ? { number: this.q(n), hash: b.hash, timestamp: this.q(b.timestamp) } : null;
  };
  handle(method: string, params: unknown[]): unknown {
    this.calls.push(method);
    const num = (x: unknown) => (x === "latest" ? this.head : x === "finalized" || x === "safe" ? this.verified : Number(BigInt(x as string)));
    switch (method) {
      case "eth_blockNumber":
        return this.q(this.head);
      case "eth_getBlockByNumber":
        return this.blockObj(num(params[0]));
      case "eth_getTransactionReceipt": {
        const r = this.receipts.get(params[0] as string);
        return r ? { blockNumber: this.q(r.blockNumber), blockHash: r.blockHash, status: r.status } : null;
      }
      case "zkevm_batchNumber":
        return this.q(Math.floor(this.head / this.blocksPerBatch));
      case "zkevm_virtualBatchNumber":
        return this.q(Math.floor(this.virtualized / this.blocksPerBatch));
      case "zkevm_verifiedBatchNumber":
        return this.q(Math.floor(this.verified / this.blocksPerBatch));
      case "zkevm_consolidatedBlockNumber":
        return this.q(this.verified);
      case "zkevm_batchNumberByBlockNumber":
        return num(params[0]) <= this.head ? this.q(Math.floor(num(params[0]) / this.blocksPerBatch)) : null;
      case "zkevm_isBlockVirtualized":
        return num(params[0]) <= this.virtualized;
      case "zkevm_isBlockConsolidated":
        return num(params[0]) <= this.verified;
      default:
        throw new Error("unknown method " + method);
    }
  }
  fetch: FetchLike = async (_url, init) => {
    if (this.failNext > 0) {
      this.failNext--;
      return { ok: false, status: 503, json: async () => ({}) };
    }
    const body = JSON.parse(init.body) as { id: number; method: string; params: unknown[] } | Array<{ id: number; method: string; params: unknown[] }>;
    const one = (r: { id: number; method: string; params: unknown[] }) => {
      try {
        return { jsonrpc: "2.0", id: r.id, result: this.handle(r.method, r.params) };
      } catch (e) {
        return { jsonrpc: "2.0", id: r.id, error: { code: -32601, message: (e as Error).message } };
      }
    };
    const out = Array.isArray(body) ? body.map(one) : one(body);
    return { ok: true, status: 200, json: async () => out };
  };
}
