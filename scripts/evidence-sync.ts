/**
 * pnpm evidence:sync — add to docs/EVIDENCE.md every escrow transaction that is on chain but not yet listed.
 *
 * Scripts log their own transactions as they send them. Payments made through the live site (visitors, the
 * record:demo runs) and settles sent by the deployed keeper happen elsewhere, so this reads the escrow's events
 * from its deploy block and appends the missing transactions, stamped with their block time. Read-only on chain.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPublicClient, decodeEventLog, decodeFunctionData, http, type Address, type Hex } from "viem";
import { aevumTestnet, getAllLogsChunked, holdfastEscrowAbi } from "@aevum-kit/aevum";
import { EXPLORER, ROOT, RPC_URL } from "./lib/env";

const deploy = JSON.parse(readFileSync(resolve(ROOT, "evidence/deploy.json"), "utf8")) as { escrow: Address; block: number };
const escrow = (process.env.ESCROW_ADDRESS ?? deploy.escrow) as Address;
const evPath = resolve(ROOT, "docs/EVIDENCE.md");
if (!existsSync(evPath)) throw new Error("docs/EVIDENCE.md is missing");
const listed = readFileSync(evPath, "utf8").toLowerCase();

const pub = createPublicClient({ chain: aevumTestnet, transport: http(RPC_URL) });
if ((await pub.getChainId()) !== 44005) throw new Error("evidence:sync only runs against Aevum testnet (44005)");
const head = await pub.getBlockNumber();
const logs = await getAllLogsChunked(pub, { address: escrow, fromBlock: BigInt(deploy.block), toBlock: head });

type Row = { tx: Hex; block: bigint; parts: string[] };
const byTx = new Map<Hex, Row>();
for (const l of logs) {
  let d;
  try {
    d = decodeEventLog({ abi: holdfastEscrowAbi, data: l.data, topics: l.topics });
  } catch {
    continue;
  }
  const a = d.args as unknown as Record<string, unknown>;
  const order = String(a.orderId ?? "").slice(0, 10);
  const part =
    d.eventName === "Paid" ? `Paid order ${order}… ${Number(a.amount) / 1e6} tUSD8 from ${String(a.payer)}`
    : d.eventName === "Settled" ? `Settled order ${order}…, verifiedBatch ${String(a.verifiedBatch)}`
    : d.eventName === "Refunded" ? `Refunded order ${order}…`
    : d.eventName === "PolicySet" ? `policy set for ${String(a.merchant)}`
    : d.eventName;
  const tx = l.transactionHash!;
  if (listed.includes(tx.toLowerCase())) continue;
  const row = byTx.get(tx) ?? { tx, block: l.blockNumber!, parts: [] };
  row.parts.push(part);
  byTx.set(tx, row);
}

const rows = [...byTx.values()].sort((a, b) => Number(a.block - b.block));
for (const r of rows) {
  const [tx, block] = await Promise.all([pub.getTransaction({ hash: r.tx }), pub.getBlock({ blockNumber: r.block })]);
  let fn = "escrow call";
  try {
    fn = decodeFunctionData({ abi: holdfastEscrowAbi, data: tx.input }).functionName;
  } catch {
    /* keep the generic label */
  }
  const gasless = fn === "payWithAuthorization" || fn === "setPolicyWithSig" ? " (gasless)" : "";
  const when = new Date(Number(block.timestamp) * 1000).toISOString();
  const note = `${r.parts.join("; ")}; block ${r.block}; sent by ${tx.from}; found on chain by evidence:sync`;
  appendFileSync(evPath, `| ${when} | ${fn}${gasless} | [${r.tx.slice(0, 10)}…](${EXPLORER}/tx/${r.tx}) | ${note} |\n`);
  console.log(`added ${fn} ${r.tx}`);
}
console.log(`${rows.length} transaction(s) added; ${logs.length} escrow events scanned up to block ${head}.`);
