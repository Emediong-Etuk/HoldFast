import type { Metadata } from "next";
import { AgentsClient } from "./AgentsClient";
export const metadata: Metadata = { title: "Agents", description: "An agent paying for data over HTTP 402 with tUSD8, and refusing hostile payment requests." };
export default function Page() {
  return <AgentsClient />;
}
