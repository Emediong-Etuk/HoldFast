"use client";
/**
 * Demo burner wallet. The key is generated in this browser and kept in sessionStorage only: it never
 * reaches our server, and it disappears when the tab closes. It only ever holds one demo price of tUSD8.
 */
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

const KEY = "holdfast:burner";

export function loadBurner(): PrivateKeyAccount | null {
  try {
    const k = sessionStorage.getItem(KEY);
    return k && /^0x[0-9a-f]{64}$/i.test(k) ? privateKeyToAccount(k as `0x${string}`) : null;
  } catch {
    return null;
  }
}

export function newBurner(): PrivateKeyAccount {
  const k = generatePrivateKey();
  try {
    sessionStorage.setItem(KEY, k);
  } catch {
    /* storage blocked: the burner lives for this page only */
  }
  return privateKeyToAccount(k);
}

export function forgetBurner() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
