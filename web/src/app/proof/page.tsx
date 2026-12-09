import type { Metadata } from "next";
import { ProofClient } from "./ProofClient";
export const metadata: Metadata = { title: "Proof", description: "Every Holdfast claim with its transaction, block, RPC call or test." };
export default function Page() {
  return <ProofClient />;
}
