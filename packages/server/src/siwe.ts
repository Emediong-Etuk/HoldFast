/** Sign-In with Ethereum for the merchant console (webhook CRUD). Session = HMAC-signed cookie value. */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getAddress, type Address } from "viem";
import { parseSiweMessage, validateSiweMessage } from "viem/siwe";
import type { Clients } from "./chain";
import type { DB } from "./db";
import { HoldfastError } from "./errors";

export function newNonce(db: DB): string {
  const n = randomBytes(12).toString("hex");
  db.$client.prepare("INSERT INTO siwe_nonces(nonce, created_at) VALUES(?, ?)").run(n, Date.now());
  db.$client.prepare("DELETE FROM siwe_nonces WHERE created_at < ?").run(Date.now() - 3600_000);
  return n;
}

export async function verifySiwe(cl: Clients, db: DB, message: string, signature: `0x${string}`, domain: string): Promise<Address> {
  if (message.length > 2000) throw new HoldfastError("bad_siwe", "Sign-in message too long.", 400);
  const parsed = parseSiweMessage(message);
  if (!parsed.nonce || !parsed.address) throw new HoldfastError("bad_siwe", "Malformed sign-in message.", 400);
  const row = db.$client.prepare("SELECT used, created_at AS c FROM siwe_nonces WHERE nonce = ?").get(parsed.nonce) as { used: number; c: number } | undefined;
  if (!row || row.used || Date.now() - row.c > 600_000) throw new HoldfastError("bad_siwe", "Sign-in expired. Try again.", 401);
  if (!validateSiweMessage({ message: parsed, domain, nonce: parsed.nonce })) throw new HoldfastError("bad_siwe", "Sign-in message is for another site or has expired.", 401);
  const ok = await cl.pub.verifyMessage({ address: parsed.address, message, signature }).catch(() => false);
  if (!ok) throw new HoldfastError("bad_siwe", "Signature does not match.", 401);
  db.$client.prepare("UPDATE siwe_nonces SET used = 1 WHERE nonce = ?").run(parsed.nonce);
  return getAddress(parsed.address);
}

export function sessionToken(secret: string, address: Address, ttlSec = 8 * 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const body = `${address.toLowerCase()}.${exp}`;
  return `${body}.${createHmac("sha256", secret).update(body).digest("hex")}`;
}

export function readSession(secret: string, token: string | undefined | null): Address | null {
  if (!token) return null;
  const [addr, exp, mac] = token.split(".");
  if (!addr || !exp || !mac) return null;
  const want = createHmac("sha256", secret).update(`${addr}.${exp}`).digest();
  const got = Buffer.from(mac, "hex");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  if (Number(exp) < Date.now() / 1000) return null;
  return getAddress(addr);
}
