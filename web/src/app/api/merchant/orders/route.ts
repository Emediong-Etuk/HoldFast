import { zAddress } from "@holdfast/quotes";
import { holdfastEscrowAbi } from "@aevum-kit/aevum";
import { listPayments } from "@holdfast/server";
import { erc20Abi } from "viem";
import { ctx, handle, json } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public: a merchant's orders (indexed from chain) and balances: Settled (spendable) vs Paid (in flight). */
export const GET = handle(async (req) => {
  const merchant = zAddress.parse(new URL(req.url).searchParams.get("merchant") ?? "");
  const x = await ctx(req);
  const [inFlight, spendable, policy] = await Promise.all([
    x.cl.pub.readContract({ address: x.c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "unsettledOf", args: [merchant] }),
    x.cl.pub.readContract({ address: x.c.TUSD8_ADDRESS, abi: erc20Abi, functionName: "balanceOf", args: [merchant] }),
    x.cl.pub.readContract({ address: x.c.ESCROW_ADDRESS, abi: holdfastEscrowAbi, functionName: "policyOf", args: [merchant] }),
  ]);
  return json({ merchant, balances: { paidInFlight: inFlight.toString(), settledSpendable: spendable.toString() }, policy, orders: listPayments(x.db, { merchant, limit: 100 }) });
});
