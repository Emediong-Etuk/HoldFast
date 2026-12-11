import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { ArchitectureDiagram } from "@/components/ArchitectureDiagram";

export const metadata: Metadata = { title: "Docs", description: "Integrate Holdfast checkout, verify webhooks, call the 402 agent API, read finality." };

const REPO = process.env.NEXT_PUBLIC_REPO_URL ?? "https://github.com/emediong-etuk/holdfast";

function Code({ children }: { children: string }) {
  return <pre tabIndex={0} aria-label="Code example" className="mt-3 overflow-x-auto rounded-xl border border-ink-700 bg-ink-950 p-4 text-[12.5px] leading-relaxed text-fg-2">{children.trim()}</pre>;
}
function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 border-t border-ink-700 pt-10">
      <h2 className="text-2xl font-semibold">
        <a href={`#${id}`} className="text-fg no-underline hover:no-underline">{title}</a>
      </h2>
      <div className="mt-3 space-y-3 text-fg-2 [&_code]:rounded [&_code]:bg-ink-800 [&_code]:px-1 [&_code]:text-[0.9em]">{children}</div>
    </section>
  );
}

const TOC = [
  ["model", "The model: Paid vs Settled"],
  ["architecture", "Architecture"],
  ["checkout", "Accept a payment"],
  ["webhooks", "Webhooks"],
  ["agents", "Agent API (HTTP 402)"],
  ["finality", "Finality API"],
  ["contract", "The escrow contract"],
  ["threat-model", "Threat model"],
  ["tests", "Tests"],
  ["self-host", "Run it yourself"],
];

export default function Docs() {
  return (
    <div className="shell mt-10 grid gap-10 lg:grid-cols-[220px_1fr]" id="tour-docs">
      <nav aria-label="On this page" className="hidden lg:block">
        <div className="sticky top-20 space-y-1 text-sm">
          <p className="eyebrow mb-2">On this page</p>
          {TOC.map(([id, t]) => (
            <a key={id} href={`#${id}`} className="block rounded px-2 py-1 text-muted no-underline hover:bg-ink-800 hover:text-fg hover:no-underline">{t}</a>
          ))}
        </div>
      </nav>
      <article className="min-w-0 space-y-10">
        <header>
          <p className="eyebrow">Documentation</p>
          <h1 className="mt-2 text-3xl font-semibold sm:text-4xl">Build on Holdfast</h1>
          <p className="mt-3 max-w-2xl text-fg-2">Everything here is open source in <a href={REPO}>the repository</a>. The API is the one this site uses.</p>
        </header>

        <Section id="model" title="The model: Paid vs Settled">
          <p>
            Aevum is a Polygon-CDK chain. A transaction is in a block within one to two seconds (1.0 s on average on 2026-12-09, 2.1 s on 2026-12-10), but that block is <em>soft</em> until the batch containing it is verified by M-of-N validators. We
            measured the gap at about 4,900 blocks (about 83 minutes; p95 about 97 minutes), and verification arrives in bursts. Holdfast therefore has two honest states:
          </p>
          <ul className="list-disc space-y-1 pl-6">
            <li><strong className="text-soft-2">Paid</strong> — the exact amount is in the escrow, at the first block. The merchant does not have it. The block can still roll back.</li>
            <li><strong className="text-final-2">Settled</strong> — the batch is verified (<code>zkevm_verifiedBatchNumber</code> covers the block) and the escrow released the funds to the merchant.</li>
          </ul>
          <p>Between them the receipt shows Batched and Posted to L1, each with its RPC evidence. A rollback is detected by block hash and the watchtower re-submits the same signed authorization.</p>
        </Section>

        <Section id="architecture" title="Architecture">
          <p>
            One contract, one finality library, one keeper. The web app and the keeper are two processes in one container sharing a SQLite file, and each holds only its own key.
          </p>
          <ArchitectureDiagram />
          <details className="mt-3">
            <summary className="cursor-pointer text-sm text-muted">Mermaid source (also rendered in the README)</summary>
            <Code>{`
flowchart LR
  buyer[Buyer: burner or wallet] -- EIP-3009 signature --> web
  agent[Agent CLI] -- 402 / X-PAYMENT --> web
  merchant[Merchant] -- signed quote + policy --> web
  web[Web app: quotes, relayer, 402 rail, delivery] -- payWithAuthorization --> escrow[(HoldfastEscrow)]
  keeper[Keeper: indexer, settler, watchtower, webhooks] -- settleMany verifiedBatch --> escrow
  keeper -- zkevm_* finality --> rpc[Aevum RPC 44005]
  web -- reads --> rpc
  keeper -- signed webhooks --> merchant
  web --- db[(SQLite)]
  keeper --- db
`}</Code>
          </details>
        </Section>

        <Section id="checkout" title="Accept a payment">
          <p>1. Sign a quote with your merchant key (EIP-712, domain <code>Holdfast / 1</code>, chain 44005, verifying contract = the escrow):</p>
          <Code>{`
import { quoteTypedData, randomOrderId, memoHashOf, encodeSignedQuote, ZERO_ADDRESS } from "@holdfast/quotes";

const memo = { item: "sku-42", price: "12.50" };
const quote = { merchant, orderId: randomOrderId(), amount: 12_500_000n, payer: ZERO_ADDRESS,
                validUntil: BigInt(now + 3600), memoHash: memoHashOf(memo) };
const merchantSig = await merchantAccount.signTypedData(quoteTypedData(44005, ESCROW, quote));
const link = \`https://holdfast-bny6.onrender.com/pay#q=\${encodeSignedQuote({ quote, merchantSig, memo, chainId: 44005, escrow: ESCROW })}\`;`}</Code>
          <p>
            2. The buyer opens the link, signs <code>receiveWithAuthorization</code> for exactly <code>amount</code> to the escrow with nonce{" "}
            <code>keccak256(abi.encode(escrow, merchant, orderId))</code>, and our relayer submits <code>payWithAuthorization</code>. Or the buyer calls <code>pay(quote, sig)</code> after an approve.
          </p>
          <p>3. Deliver according to your on-chain policy (see <code>GET /api/deliver/:merchant/:orderId</code>) and settle with your keeper, or let ours do it.</p>
        </Section>

        <Section id="webhooks" title="Webhooks">
          <p>
            Sign in on <Link href="/merchant">/merchant</Link> with your wallet (SIWE) and add an https endpoint. Every stage change is POSTed with{" "}
            <code>Holdfast-Signature: t=&lt;unix&gt;,v1=&lt;hex hmac-sha256(secret, t + &quot;.&quot; + body)&gt;</code> and <code>Holdfast-Event-Id</code>. Retries back off up to 1 h for 24 h.
            Private, loopback and metadata addresses are refused, checked again at connect time.
          </p>
          <Code>{`
import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyWebhook(secret: string, header: string | null, rawBody: string, seen: Set<string>, eventId: string) {
  if (!header) return false;
  const { t, v1 } = Object.fromEntries(header.split(",").map((kv) => kv.split("=", 2)));
  if (!t || !v1 || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;       // ±5 min
  const want = createHmac("sha256", secret).update(\`\${t}.\${rawBody}\`).digest();
  const got = Buffer.from(v1, "hex");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return false;
  if (seen.has(eventId)) return false;                                                  // replay
  seen.add(eventId);
  return true;
}`}</Code>
          <p>Events: <code>payment.paid</code>, <code>payment.batched</code>, <code>payment.virtualized</code>, <code>payment.verified</code>, <code>payment.settled</code>, <code>payment.reorged</code>, <code>payment.resubmitted</code>, <code>payment.cancelled</code>, <code>payment.refunded</code>.</p>
        </Section>

        <Section id="agents" title="Agent API (HTTP 402)">
          <p>Scheme <code>holdfast-exact</code>, network <code>aevum-testnet</code>. Topics: <code>pulse</code> (0.01 tUSD8, served at Paid) and <code>dataset</code> (0.50 tUSD8, served at Settled).</p>
          <Code>{`
$ curl -i https://holdfast-bny6.onrender.com/api/agent/data/pulse
HTTP/1.1 402 Payment Required
{ "x402Version": 1, "accepts": [{
    "scheme": "holdfast-exact", "network": "aevum-testnet", "chainId": 44005,
    "asset": "<tUSD8>", "payTo": "<escrow>", "maxAmountRequired": "10000",
    "quote": { "quote": {…}, "merchantSig": "0x…", "memo": {…} },
    "authorization": { "primaryType": "ReceiveWithAuthorization", "domain": {…},
                       "message": { "to": "<escrow>", "value": "10000", "nonce": "0x…" },
                       "minValidForSeconds": 6300, "maxValidForSeconds": 86400 },
    "deliverMessage": "holdfast:deliver:<merchant>:<orderId>",
    "policy": { "instantDeliveryMax": "50000", "settleStage": 3, … } }] }

# sign both locally, then retry with
X-PAYMENT: base64url({ x402Version: 1, scheme, network,
                       payload: { signedQuote, authorization: {from, validAfter, validBefore, signature}, deliverSignature } })

→ 200 + data + X-PAYMENT-RESPONSE                         (instant tier, or Settled)
→ 202 + Retry-After + X-PAYMENT-RESPONSE {stage, etaSec}   (paid; waiting for Settled — retry the same header)
→ 402 + { error }                                          (payment rejected; nothing was charged)`}</Code>
          <p>
            Before signing, a client must check the 402 against values it pinned itself: chain, token, escrow, the per-order nonce, the memo hash, the delivery message, the merchant signature,
            price ≤ max-per-call and the remaining budget. <code>@holdfast/agent</code> does all of this; see <Link href="/agents">/agents</Link>.
          </p>
        </Section>

        <Section id="finality" title="Finality API">
          <ul className="list-disc space-y-1 pl-6">
            <li><code>GET /api/finality/now</code> — head, batch, virtual batch, verified batch, verified block, soft-zone lag.</li>
            <li><code>GET /api/finality/stats?window=1h|24h</code> — lag and time-to-verified percentiles, per-stage times of tracked payments, a chart series.</li>
            <li><code>GET /api/tx/:hash/finality</code> — the ladder for any Aevum transaction, with the RPC calls that prove each stage.</li>
            <li><code>GET /api/orders/:merchant/:orderId</code> — escrow state, policy, stage times, transactions.</li>
            <li><code>GET /api/health</code> — RPC, keeper heartbeat, relayer balance, finality source.</li>
          </ul>
          <p>The library behind it is <code>@holdfast/finality</code>: sources for CDK RPC, the <code>finalized</code> tag, and a simulator; reorg detection; a circuit breaker that degrades rather than guesses.</p>
        </Section>

        <Section id="contract" title="The escrow contract">
          <p>
            <code>HoldfastEscrow.sol</code> (Solidity 0.8.24, Shanghai) has no owner, admin, pause, upgrade or sweep. It records each order once, checks it received exactly the amount (balance
            delta), and releases to the merchant on <code>settle</code> by the merchant&apos;s keeper — or by anyone 24 hours after payment. Merchants set their delivery policy on-chain, gaslessly
            via <code>setPolicyWithSig</code>.
          </p>
          <Code>{`
function payWithAuthorization(Quote q, bytes merchantSig, address from, uint256 validAfter, uint256 validBefore, uint8 v, bytes32 r, bytes32 s);
function pay(Quote q, bytes merchantSig);
function settle(address merchant, bytes32 orderId);
function settleMany(address merchant, bytes32[] orderIds);
function refund(bytes32 orderId);                 // merchant only, before settle
function cancelQuote(bytes32 orderId);            // merchant only, before pay
function setPolicy(Policy p);  function setPolicyWithSig(address merchant, Policy p, uint256 deadline, bytes sig);`}</Code>
        </Section>

        <Section id="threat-model" title="Threat model">
          <p>
            Each control and the test that proves it is listed in <a href={`${REPO}/blob/main/THREAT_MODEL.md`}>THREAT_MODEL.md</a>: front-running an authorization, replay across orders and chains,
            fee-on-transfer or lying tokens, reentrancy, rollbacks, a cancelled authorization inside the soft zone, a vanished keeper, SSRF via webhooks, forged webhooks, hostile 402 bodies,
            relayer draining, spoofed IP headers, and key handling.
          </p>
        </Section>

        <Section id="tests" title="Tests">
          <p>
            Foundry unit and fuzz tests (10,000 runs), invariants (256 × 100), fork tests against the real tUSD8; Vitest for the libraries, server, keeper chaos (rollbacks, RPC faults),
            and the agent; Playwright end-to-end with axe. The generated report is <a href={`${REPO}/blob/main/docs/TEST_REPORT.md`}>TEST_REPORT.md</a>; a summary is on <Link href="/proof">/proof</Link>.
          </p>
        </Section>

        <Section id="self-host" title="Run it yourself">
          <Code>{`
git clone ${REPO} && cd holdfast
pnpm install
pnpm test                 # TypeScript suites (anvil + AevumSim, no network)
pnpm test:contracts       # Foundry
cp .env.example .env      # fill ESCROW_ADDRESS and keys (never anvil keys on 44005)
pnpm dev:all              # web + keeper`}</Code>
        </Section>
      </article>
    </div>
  );
}
