import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ReceiptClient } from "./ReceiptClient";

export const metadata: Metadata = { title: "Receipt", description: "Live finality for one Holdfast order." };

export default async function ReceiptPage({ params }: { params: Promise<{ merchant: string; orderId: string }> }) {
  const { merchant, orderId } = await params;
  if (!/^0x[0-9a-fA-F]{40}$/.test(merchant) || !/^0x[0-9a-fA-F]{64}$/.test(orderId)) notFound();
  return <ReceiptClient merchant={merchant} orderId={orderId} />;
}
