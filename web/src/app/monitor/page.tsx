import type { Metadata } from "next";
import { MonitorClient } from "./MonitorClient";
export const metadata: Metadata = { title: "Finality monitor", description: "Live Aevum soft-zone lag, batches and time to verified, measured from zkevm_* RPC." };
export default function Page() {
  return <MonitorClient />;
}
