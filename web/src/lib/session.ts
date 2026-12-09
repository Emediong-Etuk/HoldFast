import "server-only";
import { cookies } from "next/headers";
import { HoldfastError, readSession, type Config } from "@holdfast/server";

export const SESSION_COOKIE = "hf_session";

export async function requireMerchant(c: Config) {
  const jar = await cookies();
  const addr = readSession(c.WEBHOOK_SIGNING_SALT + ":session", jar.get(SESSION_COOKIE)?.value);
  if (!addr) throw new HoldfastError("unauthenticated", "Sign in with the merchant wallet first.", 401, "Click “Sign in with Ethereum”.");
  return addr;
}
