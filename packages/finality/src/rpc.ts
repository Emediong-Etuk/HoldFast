/**
 * A small, polite JSON-RPC client for the public Aevum RPC.
 * - JSON-RPC batching (Aevum accepts arrays), with per-call fallback if a server refuses batches.
 * - Timeouts, exponential backoff with jitter.
 * - A circuit breaker: after `breakerThreshold` consecutive failures it opens for `breakerCooldownMs`
 *   and every call fails fast with RpcDegradedError. UIs show "RPC degraded" instead of wrong data.
 * - Every successful call can be recorded as replayable evidence `{ method, params, result, at }`.
 */

export interface Evidence {
  method: string;
  params: unknown[];
  result: unknown;
  at: string;
}

export interface RpcCall {
  method: string;
  params?: unknown[];
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface RpcClientOptions {
  url: string;
  timeoutMs?: number;
  retries?: number;
  baseBackoffMs?: number;
  breakerThreshold?: number;
  breakerCooldownMs?: number;
  fetch?: FetchLike;
  now?: () => number;
}

export class RpcError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
    this.name = "RpcError";
  }
}

export class RpcDegradedError extends Error {
  constructor(readonly until: number) {
    super("RPC degraded: circuit breaker open");
    this.name = "RpcDegradedError";
  }
}

interface JsonRpcResponse {
  id?: number;
  result?: unknown;
  error?: { code: number; message: string };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class RpcClient {
  readonly url: string;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly baseBackoffMs: number;
  private readonly breakerThreshold: number;
  private readonly breakerCooldownMs: number;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;
  private failures = 0;
  private openUntil = 0;
  private batchSupported = true;
  private nextId = 1;
  /** Total calls and failures, for /api/health. */
  stats = { calls: 0, failures: 0, lastError: "" as string };

  constructor(o: RpcClientOptions) {
    this.url = o.url;
    this.timeoutMs = o.timeoutMs ?? 10_000;
    this.retries = o.retries ?? 3;
    this.baseBackoffMs = o.baseBackoffMs ?? 250;
    this.breakerThreshold = o.breakerThreshold ?? 5;
    this.breakerCooldownMs = o.breakerCooldownMs ?? 15_000;
    this.fetchImpl = o.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.now = o.now ?? Date.now;
  }

  /** True while the breaker is open. */
  get degraded(): boolean {
    return this.now() < this.openUntil;
  }

  async request<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
    const [r] = await this.batch([{ method, params }]);
    return r as T;
  }

  /** Run several calls; returns results in order. Throws if any call errors. */
  async batch(calls: RpcCall[]): Promise<unknown[]> {
    if (this.degraded) throw new RpcDegradedError(this.openUntil);
    let lastErr: unknown;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      try {
        const out = await this.once(calls);
        this.failures = 0;
        return out;
      } catch (e) {
        lastErr = e;
        // JSON-RPC level errors (bad params, unknown method) are not transient: do not retry.
        if (e instanceof RpcError && e.code !== undefined && e.code !== -32000 && e.code !== -32603) break;
        if (attempt < this.retries) {
          await sleep(this.baseBackoffMs * 2 ** attempt + Math.random() * this.baseBackoffMs);
        }
      }
    }
    this.failures++;
    this.stats.failures++;
    this.stats.lastError = (lastErr as Error)?.message ?? String(lastErr);
    if (this.failures >= this.breakerThreshold) {
      this.openUntil = this.now() + this.breakerCooldownMs;
      this.failures = 0;
    }
    throw lastErr;
  }

  private async post(body: unknown): Promise<unknown> {
    this.stats.calls++;
    const res = await this.fetchImpl(this.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new RpcError(`HTTP ${res.status}`);
    return res.json();
  }

  private unwrap(method: string, r: JsonRpcResponse | undefined): unknown {
    if (!r || typeof r !== "object") throw new RpcError(`${method}: empty response`);
    if (r.error) throw new RpcError(`${method}: ${r.error.message}`, r.error.code);
    if (!("result" in r)) throw new RpcError(`${method}: no result`);
    return r.result;
  }

  private async once(calls: RpcCall[]): Promise<unknown[]> {
    if (calls.length === 1 || !this.batchSupported) {
      const out: unknown[] = [];
      for (const c of calls) {
        const r = (await this.post({ jsonrpc: "2.0", id: this.nextId++, method: c.method, params: c.params ?? [] })) as JsonRpcResponse;
        out.push(this.unwrap(c.method, r));
      }
      return out;
    }
    const ids = calls.map(() => this.nextId++);
    const body = calls.map((c, i) => ({ jsonrpc: "2.0", id: ids[i], method: c.method, params: c.params ?? [] }));
    const res = await this.post(body);
    if (!Array.isArray(res)) {
      this.batchSupported = false;
      return this.once(calls);
    }
    const byId = new Map((res as JsonRpcResponse[]).map((r) => [r.id, r]));
    return calls.map((c, i) => this.unwrap(c.method, byId.get(ids[i])));
  }
}

/** Wraps a client and records every call it makes as evidence. */
export class EvidenceRecorder {
  readonly evidence: Evidence[] = [];
  constructor(private readonly rpc: RpcClient) {}

  async batch(calls: RpcCall[]): Promise<unknown[]> {
    const results = await this.rpc.batch(calls);
    const at = new Date().toISOString();
    calls.forEach((c, i) => this.evidence.push({ method: c.method, params: c.params ?? [], result: results[i], at }));
    return results;
  }

  async request<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
    const [r] = await this.batch([{ method, params }]);
    return r as T;
  }
}

export const hexToBig = (x: unknown): bigint | null => {
  if (typeof x === "string" && /^0x[0-9a-fA-F]+$/.test(x)) return BigInt(x);
  if (typeof x === "number" && Number.isInteger(x) && x >= 0) return BigInt(x);
  return null;
};
export const toQuantity = (n: bigint | number): string => "0x" + BigInt(n).toString(16);
