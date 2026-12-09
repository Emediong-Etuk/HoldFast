/**
 * AevumSim — local stand-in for Aevum's finality pipeline.
 *
 * Forwards every JSON-RPC call to an upstream anvil (Shanghai) and answers the Polygon CDK finality
 * methods itself:
 *   zkevm_batchNumber, zkevm_virtualBatchNumber, zkevm_verifiedBatchNumber,
 *   zkevm_batchNumberByBlockNumber, zkevm_isBlockVirtualized, zkevm_isBlockConsolidated,
 *   zkevm_consolidatedBlockNumber, and eth_getBlockByNumber("safe" | "finalized").
 *
 * Finality is time-based by default (a block is virtualized `virtualizeDelayMs` after it is first seen
 * and verified `verifyDelayMs` after), and fully controllable through `sim_*` methods:
 *   sim_setDelays [virtualizeMs, verifyMs]   sim_verifyAll []   sim_pause [bool]
 *   sim_setErrorRate [0..1]                  sim_state []
 * Rolling anvil back (anvil_rollback / evm_revert / anvil_reorg) is passed through; the sim clamps
 * its frontier to the new head, but never "un-verifies" blocks unless forced (verified blocks are final).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export interface SimOptions {
  upstream: string;
  port?: number;
  host?: string;
  blocksPerBatch?: number;
  virtualizeDelayMs?: number;
  verifyDelayMs?: number;
  pollMs?: number;
  errorRate?: number;
  rand?: () => number;
}

interface RpcReq {
  jsonrpc: "2.0";
  id: number | string | null;
  method: string;
  params?: unknown[];
}

const q = (n: number) => "0x" + n.toString(16);

export class AevumSim {
  readonly o: Required<Omit<SimOptions, "rand">> & { rand: () => number };
  private server: Server | null = null;
  private timer: NodeJS.Timeout | null = null;
  private firstSeen = new Map<number, number>();
  head = 0;
  virtualizedBlock = 0;
  verifiedBlock = 0;
  paused = false;

  constructor(o: SimOptions) {
    this.o = {
      port: 8546,
      host: "127.0.0.1",
      blocksPerBatch: 5,
      virtualizeDelayMs: 4_000,
      verifyDelayMs: 15_000,
      pollMs: 250,
      errorRate: 0,
      rand: Math.random,
      ...o,
    } as AevumSim["o"];
  }

  get url() {
    return `http://${this.o.host}:${this.o.port}`;
  }

  batchOf(b: number) {
    return Math.floor(b / this.o.blocksPerBatch);
  }

  private async upstream(body: unknown): Promise<unknown> {
    const r = await fetch(this.o.upstream, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return r.json();
  }

  async refresh(now = Date.now()) {
    const r = (await this.upstream({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] })) as { result: string };
    const h = Number(BigInt(r.result));
    if (h < this.head) {
      // rollback upstream: forget first-seen of dropped heights, clamp frontier
      for (const b of [...this.firstSeen.keys()]) if (b > h) this.firstSeen.delete(b);
      if (this.virtualizedBlock > h) this.virtualizedBlock = h;
      if (this.verifiedBlock > h) this.verifiedBlock = h;
    }
    for (let b = this.head + 1; b <= h; b++) if (!this.firstSeen.has(b)) this.firstSeen.set(b, now);
    this.head = h;
    if (this.paused) return;
    let v = this.virtualizedBlock;
    let f = this.verifiedBlock;
    for (let b = Math.max(v, 0) + 1; b <= h; b++) {
      const t = this.firstSeen.get(b) ?? now;
      if (now - t >= this.o.virtualizeDelayMs) v = b;
      else break;
    }
    for (let b = Math.max(f, 0) + 1; b <= v; b++) {
      const t = this.firstSeen.get(b) ?? now;
      if (now - t >= this.o.verifyDelayMs) f = b;
      else break;
    }
    // Verification happens per batch: only whole batches become verified/virtualized.
    const wholeBatch = (b: number) => (b >= h ? b : Math.max(0, (this.batchOf(b + 1) * this.o.blocksPerBatch) - 1));
    this.virtualizedBlock = Math.max(this.virtualizedBlock, Math.min(wholeBatch(v), h));
    this.verifiedBlock = Math.max(this.verifiedBlock, Math.min(wholeBatch(f), this.virtualizedBlock));
  }

  private num(x: unknown): number {
    if (x === "latest" || x === "pending") return this.head;
    if (x === "finalized" || x === "safe") return this.verifiedBlock;
    return Number(BigInt(x as string));
  }

  async handle(req: RpcReq): Promise<unknown> {
    const p = req.params ?? [];
    const ok = (result: unknown) => ({ jsonrpc: "2.0", id: req.id, result });
    const isFinality = req.method.startsWith("zkevm_") || (req.method === "eth_getBlockByNumber" && (p[0] === "safe" || p[0] === "finalized"));
    if (isFinality && this.o.errorRate > 0 && this.o.rand() < this.o.errorRate) {
      return { jsonrpc: "2.0", id: req.id, error: { code: -32603, message: "sim: injected error" } };
    }
    switch (req.method) {
      case "zkevm_batchNumber":
        return ok(q(this.batchOf(this.head)));
      case "zkevm_virtualBatchNumber":
        return ok(q(this.batchOf(this.virtualizedBlock)));
      case "zkevm_verifiedBatchNumber":
        return ok(q(this.batchOf(this.verifiedBlock)));
      case "zkevm_consolidatedBlockNumber":
        return ok(q(this.verifiedBlock));
      case "zkevm_batchNumberByBlockNumber": {
        const b = this.num(p[0]);
        return ok(b <= this.head ? q(this.batchOf(b)) : null);
      }
      case "zkevm_isBlockVirtualized":
        return ok(this.num(p[0]) <= this.virtualizedBlock);
      case "zkevm_isBlockConsolidated":
        return ok(this.num(p[0]) <= this.verifiedBlock);
      case "eth_getBlockByNumber":
        if (p[0] === "safe" || p[0] === "finalized") {
          return this.upstream({ ...req, params: [q(this.verifiedBlock), p[1] ?? false] });
        }
        return this.upstream(req);
      case "sim_setDelays":
        this.o.virtualizeDelayMs = Number(p[0]);
        this.o.verifyDelayMs = Number(p[1]);
        return ok(true);
      case "sim_verifyAll":
        await this.refresh();
        this.virtualizedBlock = this.head;
        this.verifiedBlock = this.head;
        return ok(q(this.verifiedBlock));
      case "sim_verifyTo": {
        await this.refresh();
        const b = Math.min(this.num(p[0]), this.head);
        this.virtualizedBlock = Math.max(this.virtualizedBlock, b);
        this.verifiedBlock = Math.max(this.verifiedBlock, b);
        return ok(q(this.verifiedBlock));
      }
      case "sim_pause":
        this.paused = Boolean(p[0]);
        return ok(this.paused);
      case "sim_setErrorRate":
        this.o.errorRate = Number(p[0]);
        return ok(this.o.errorRate);
      case "sim_state":
        return ok({ head: this.head, virtualizedBlock: this.virtualizedBlock, verifiedBlock: this.verifiedBlock, paused: this.paused, ...this.o, rand: undefined });
      default: {
        const res = await this.upstream(req);
        if (["anvil_rollback", "evm_revert", "anvil_reorg", "anvil_mine", "evm_mine"].includes(req.method)) await this.refresh();
        return res;
      }
    }
  }

  private async onRequest(req: IncomingMessage, res: ServerResponse) {
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" }).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as RpcReq | RpcReq[];
      const out = Array.isArray(body) ? await Promise.all(body.map((b) => this.handle(b))) : await this.handle(body);
      res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" }).end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: (e as Error).message } }));
    }
  }

  async start(): Promise<this> {
    await this.refresh();
    this.server = createServer((req, res) => void this.onRequest(req, res));
    await new Promise<void>((r) => this.server!.listen(this.o.port, this.o.host, () => r()));
    const addr = this.server.address();
    if (addr && typeof addr === "object") this.o.port = addr.port;
    this.timer = setInterval(() => void this.refresh().catch(() => {}), this.o.pollMs);
    return this;
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
  }
}
