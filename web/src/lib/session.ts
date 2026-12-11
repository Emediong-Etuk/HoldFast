import "server-only";
import { cookies } from "next/headers";
import { HoldfastError, readSession, type Config } from "@holdfast/server";

export const SESSION_COOKIE = "hf_session";

/** The signed-in merchant's address, or null when there is no valid session. */
export async function sessionMerchant(c: Config) {
  const jar = await cookies();
  return readSession(c.WEBHOOK_SIGNING_SALT + ":session", jar.get(SESSION_COOKIE)?.value) ?? null;
}

export async function requireMerchant(c: Config) {
  const addr = await sessionMerchant(c);
  if (!addr) throw new HoldfastError("unauthenticated", "Sign in with the merchant wallet first.", 401, "Click “Sign in with Ethereum”.");
  return addr;
}
