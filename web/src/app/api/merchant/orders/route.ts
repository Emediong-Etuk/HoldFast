import { zAddress } from "@holdfast/quotes";
import { holdfastEscrowAbi } from "@aevum-kit/aevum";
import { listPayments, settledTotal } from "@holdfast/server";
import { erc20Abi } from "viem";
import { ctx, handle, json } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public: a merchant's orders (indexed from chain) and three balances, each with its source:
 * - paidInFlight: escrow.unsettledOf(merchant), paid but not yet released;
 * - settledToYou: sum of this merchant's Settled payments (escrow Settled events, indexed);
 * - walletBalance: tUSD8.balanceOf(merchant), which includes funds from anywhere, not only Holdfast.
 */
export const GET = handle(async (req) => {
  const merchant = zAddress.parse(new URL(req.url).searchParams.get("merchant") ?? "");
  const x = await ctx(req);
  const [inFlight, wallet, policy] = await Promise.all([
    x.cl.pub.readContract({ address: x.c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "unsettledOf", args: [merchant] }),
    x.cl.pub.readContract({ address: x.c.TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [merchant] }),
    x.cl.pub.readContract({ address: x.c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "policyOf", args: [merchant] }),
  ]);
  const settled = settledTotal(x.db, merchant);
  return json({
    merchant,
    balances: { paidInFlight: inFlight.toString(), settledToYou: settled.amount.toString(), settledCount: settled.count, walletBalance: wallet.toString() },
    policy,
    orders: listPayments(x.db, { merchant, limit: 100 }),
  });
});
