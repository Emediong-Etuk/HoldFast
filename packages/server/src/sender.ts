/**
 * Serialized, reorg-safe transaction sending. Every send takes a per-address lock and reads the chain's
 * `pending` nonce, so a rollback that drops our transactions (and rolls our nonce back) can never leave
 * a stale cached nonce that parks new transactions in the mempool forever.
 * Each process owns its key: the web relayer pays; the keeper settles and re-submits.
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
    const nonce = await pub.getTransactionCount({ address: wallet.account.address, blockTag: "pending" });
    return await fn(nonce);
  } finally {
    release();
  }
}
