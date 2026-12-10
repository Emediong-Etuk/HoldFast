/**
 * Serialized, reorg-safe transaction sending. Every send takes a per-address lock and reads the chain's
 * `pending` nonce, so a rollback that drops our transactions (and rolls our nonce back) can never leave
 * a stale cached nonce that parks new transactions in the mempool forever.
 * Each process owns its key: the web relayer pays; the keeper settles and re-submits.
 *
 * Aevum's public RPC is a pool of nodes at slightly different heights (measured: the head can read
 * 5,350,420 and then 5,350,369 seconds apart). So counters are read several times and the highest is
 * used (nonces only grow), a "nonce too low" rejection retries with the next nonce, and a simulated
 * revert is retried before it is believed.
 */
import type { Account, Chain, PublicClient, Transport, WalletClient } from "viem";

const locks = new Map<string, Promise<unknown>>();

export async function withNonce<T>(
  pub: PublicClient<Transport, Chain>,
  wallet: WalletClient<Transport, Chain, Account>,
  fn: (nonce: number) => Promise<T>,
): Promise<T> {
  const key = wallet.account.address.toLowerCase();
  const prev = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => (release = r));
  locks.set(key, prev.then(() => mine));
  await prev.catch(() => {});
  try {
    let nonce = await maxRead(() => pub.getTransactionCount({ address: wallet.account.address, blockTag: "pending" }).then(BigInt));
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn(Number(nonce));
      } catch (e) {
        if (attempt >= 3 || !STALE_NONCE.test(String((e as Error).message))) throw e;
        nonce += 1n;
      }
    }
  } finally {
    release();
  }
}

const STALE_NONCE = /nonce too low|already known|replacement transaction underpriced|nonce has already been used/i;

/** Highest of `n` reads of a counter that only grows (account nonce, policy nonce). Errors count as missing. */
export async function maxRead(read: () => Promise<bigint>, n = 3): Promise<bigint> {
  const xs = await Promise.all(Array.from({ length: n }, () => read().catch(() => null)));
  const ok = xs.filter((x): x is bigint => x !== null);
  if (!ok.length) return read();
  return ok.reduce((a, b) => (b > a ? b : a));
}

/**
 * The most advanced answer from a few parallel reads (by `rank`), retried while every node still answers
 * rank 0. For monotonic on-chain records such as `paymentOf(...).state` (0 none, 1 paid, then final states).
 */
export async function freshest<T>(read: () => Promise<T>, rank: (t: T) => number, n = 3, tries = 4, delayMs = 1000): Promise<T> {
  for (let i = 1; ; i++) {
    const xs = (await Promise.all(Array.from({ length: n }, () => read().catch(() => null)))).filter((x): x is Awaited<T> => x !== null);
    if (!xs.length) {
      if (i >= tries) return read();
    } else {
      const best = xs.reduce((a, b) => (rank(b) > rank(a) ? b : a));
      if (rank(best) > 0 || i >= tries) return best;
    }
    await new Promise((r) => setTimeout(r, delayMs));
  }
}

/** A revert from one lagging node is not the truth: retry a simulation before believing it. */
export async function simulateFresh<T>(sim: () => Promise<T>, tries = 3, delayMs = 1500): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await sim();
    } catch (e) {
      if (i >= tries) throw e;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}
