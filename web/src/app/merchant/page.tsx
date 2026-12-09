import type { Metadata } from "next";
import { MerchantClient } from "./MerchantClient";
export const metadata: Metadata = { title: "Merchant", description: "Settled vs in-flight balances, on-chain delivery policy, payment links and signed webhooks." };
export default function Page() {
  return <MerchantClient />;
}
