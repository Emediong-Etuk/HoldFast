import type { Metadata } from "next";
import { TryClient } from "./TryClient";

export const metadata: Metadata = { title: "Try it", description: "Buy a real digital good with tUSD8 on Aevum and watch Paid turn into Settled." };

export default function TryPage() {
  return <TryClient />;
}
