import type { Metadata } from "next";
import { PayClient } from "./PayClient";
export const metadata: Metadata = { title: "Pay", description: "Pay a Holdfast payment link with tUSD8 on Aevum." };
export default function Page() {
  return <PayClient />;
}
