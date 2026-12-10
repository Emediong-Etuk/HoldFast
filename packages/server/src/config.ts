/**
 * Holdfast configuration. Validated once at boot; a missing or malformed required value fails fast
 * with a clear message. anvil's public keys are refused on the real Aevum testnet (44005).
 */
import { z } from "zod";
import { getAddress, isAddress, isHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { isAnvilAccount, TUSD8_ADDRESS } from "@aevum-kit/aevum";

const addr = z
  .string()
  .trim()
  .refine((s) => isAddress(s), "must be a 0x address")
  .transform((s) => getAddress(s) as Address);
const pk = z
  .string()
  .trim()
  .transform((s) => (s.startsWith("0x") ? s : `0x${s}`))
  .refine((s) => isHex(s) && s.length === 66, "must be a 32-byte hex private key")
  .transform((s) => s as Hex);

const EnvSchema = z.object({
  AEVUM_RPC_URL: z.string().url().default("https://rpc-test.qday.info"),
  CHAIN_ID: z.coerce.number().int().default(44005),
  TUSD8_ADDRESS: addr.default(TUSD8_ADDRESS),
  ESCROW_ADDRESS: addr,
  ESCROW_DEPLOY_BLOCK: z.coerce.bigint(),
  RELAYER_PRIVATE_KEY: pk.optional(),
  KEEPER_PRIVATE_KEY: pk.optional(),
  DEMO_MERCHANT_PRIVATE_KEY: pk.optional(),
  AGENT_PRIVATE_KEY: pk.optional(),
  /** Public: lets processes that do not hold the keeper key (the web app) show which keeper settles. */
  KEEPER_ADDRESS: addr.optional(),
  DATA_DIR: z.string().default("./data"),
  WEBHOOK_SIGNING_SALT: z.string().min(16, "WEBHOOK_SIGNING_SALT must be at least 16 characters").default("dev-only-salt-change-me-please"),
  TRUSTED_IP_HEADER: z.string().optional(),
  FINALITY_SOURCE: z.enum(["auto", "cdk", "finalized-tag", "sim"]).default("auto"),
  EXPLORER_URL: z.string().default("https://explorer-test.qday.info"),
  PUBLIC_BASE_URL: z.string().default("http://localhost:3000"),
  DRIP_DAILY_CAP: z.coerce.bigint().default(3_000_000n),
  RELAYER_DAILY_TX_LIMIT: z.coerce.number().int().default(500),
  KEEPER_POLL_MS: z.coerce.number().int().default(5000),
  /** Upper bound we accept for validBefore - now. */
  MAX_AUTH_WINDOW_SEC: z.coerce.number().int().default(86400),
  /** Floor added to measured p95 time-to-verified for validBefore. */
  AUTH_WINDOW_MARGIN_SEC: z.coerce.number().int().default(900),
  NODE_ENV: z.string().default("development"),
});

export type Config = z.output<typeof EnvSchema> & {
  relayerAddress?: Address;
  keeperAddress?: Address;
  demoMerchantAddress?: Address;
  agentAddress?: Address;
  isRealTestnet: boolean;
};

export class ConfigError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "ConfigError";
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // Render sets RENDER_EXTERNAL_URL (https://<service>.onrender.com); use it when PUBLIC_BASE_URL is not set.
  const parsed = EnvSchema.safeParse(env.PUBLIC_BASE_URL || !env.RENDER_EXTERNAL_URL ? env : { ...env, PUBLIC_BASE_URL: env.RENDER_EXTERNAL_URL });
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
    throw new ConfigError(`Holdfast configuration is invalid:\n${lines.join("\n")}\nSee .env.example for every value.`);
  }
  const c = parsed.data;
  const isRealTestnet = c.CHAIN_ID === 44005;
  if (c.NODE_ENV === "production" && c.WEBHOOK_SIGNING_SALT === "dev-only-salt-change-me-please") {
    throw new ConfigError("WEBHOOK_SIGNING_SALT must be set in production (openssl rand -hex 32).");
  }
  const who = (k: Hex | undefined, name: string) => {
    if (!k) return undefined;
    const a = privateKeyToAccount(k).address;
    if (isRealTestnet && isAnvilAccount(a)) {
      throw new ConfigError(`${name} is one of anvil's public test keys. On Aevum testnet bots would drain it. Use a fresh key.`);
    }
    return a;
  };
  return {
    ...c,
    relayerAddress: who(c.RELAYER_PRIVATE_KEY, "RELAYER_PRIVATE_KEY"),
    keeperAddress: who(c.KEEPER_PRIVATE_KEY, "KEEPER_PRIVATE_KEY") ?? c.KEEPER_ADDRESS,
    demoMerchantAddress: who(c.DEMO_MERCHANT_PRIVATE_KEY, "DEMO_MERCHANT_PRIVATE_KEY"),
    agentAddress: who(c.AGENT_PRIVATE_KEY, "AGENT_PRIVATE_KEY"),
    isRealTestnet,
  };
}

let cached: Config | null = null;
export function config(): Config {
  if (!cached) cached = loadConfig();
  return cached;
}
/** Tests only. */
export function setConfig(c: Config | null) {
  cached = c;
}
