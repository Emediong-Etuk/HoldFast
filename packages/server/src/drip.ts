/**
 * Demo drip: sends exactly a demo product's price in tUSD8 from the demo merchant to a brand-new burner.
 * Rules: burner has zero tUSD8, zero tQDAY and nonce 0; one drip per address ever; one per IP per 10 min;
 * global daily cap (default 3 tUSD8); only demo prices. The money comes back to the demo merchant on settle.
 */
import { erc20Abi, type Address, type Hex } from "viem";
import { productById } from "./demo";
import type { Config } from "./config";
import type { Clients } from "./chain";
import { HoldfastError } from "./errors";
import { dailyAdd, hit } from "./ratelimit";
import { keeperAction, type DB } from "./db";
import { withNonce } from "./sender";

export async function drip(c: Config, cl: Clients, db: DB, to: Address, productId: string, ipHash: string, now = Date.now()): Promise<{ txHash: Hex; amount: string }> {
  const product = productById(productId);
  if (!product) throw new HoldfastError("unknown_product", "Unknown demo product.", 400);
  if (!cl.merchant) throw new HoldfastError("drip_offline", "The demo drip is not configured.", 503, "Use your own wallet with tUSD8 from the faucet.");
  const exists = db.$client.prepare("SELECT 1 FROM drips WHERE address = ?").get(to.toLowerCase());
  if (exists) throw new HoldfastError("already_dripped", "This demo wallet was already funded.", 409, "Start a fresh demo wallet.");
  const [bal, gas, nonce] = await Promise.all([
    cl.pub.readContract({ address: c.TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [to] }),
    cl.pub.getBalance({ address: to }),
    cl.pub.getTransactionCount({ address: to }),
  ]);
  if (bal !== 0n || gas !== 0n || nonce !== 0) throw new HoldfastError("not_a_burner", "The drip only funds brand-new demo wallets.", 400, "Start a fresh demo wallet.");
  if (!hit(db, `drip:ip:${ipHash}`, 600, 1, now)) throw new HoldfastError("rate_limited", "One demo drip per 10 minutes from your network.", 429, "Try again later, or use your own wallet.");
  if (!dailyAdd(db, "drip.amount", product.price, c.DRIP_DAILY_CAP, now)) throw new HoldfastError("daily_cap", "Today's demo budget is used up.", 503, "Use your own wallet with tUSD8 from the QDay faucet.");
  const m = cl.merchant;
  const txHash = await withNonce(cl.pub, m, (nonce) =>
    m.writeContract({ address: c.TUSD8_ADDRESS, abi: erc20Abi, functionName: "transfer", args: [to, product.price], type: "legacy", gas: 100_000n, nonce }),
  );
  db.$client.prepare("INSERT INTO drips(address, ip_hash, amount, tx_hash, created_at) VALUES(?, ?, ?, ?, ?)").run(to.toLowerCase(), ipHash, product.price.toString(), txHash, now);
  keeperAction(db, "drip", { txHash, to, amount: product.price.toString() });
  return { txHash, amount: product.price.toString() };
}
