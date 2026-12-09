"use client";
/** One signer shape for the in-browser burner and for a connected wallet. Keys never leave the browser. */
import type { Address, Hex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { useAccount, useWalletClient } from "wagmi";

/** Structural EIP-712 payload (viem's generic type is too strict to pass through an interface). */
export interface TypedPayload {
  domain: object;
  types: object;
  primaryType: string;
  message: object;
}

export interface Signer {
  kind: "burner" | "wallet";
  address: Address;
  signTypedData: (td: TypedPayload) => Promise<Hex>;
  signMessage: (message: string) => Promise<Hex>;
}

export function burnerSigner(a: PrivateKeyAccount): Signer {
  return {
    kind: "burner",
    address: a.address,
    signTypedData: (td) => a.signTypedData(td as unknown as Parameters<PrivateKeyAccount["signTypedData"]>[0]),
    signMessage: (message) => a.signMessage({ message }),
  };
}

export function useWalletSigner(): Signer | null {
  const { address } = useAccount();
  const { data: wc } = useWalletClient();
  if (!address || !wc) return null;
  return {
    kind: "wallet",
    address,
    signTypedData: (td) => wc.signTypedData({ account: address, ...td } as unknown as Parameters<typeof wc.signTypedData>[0]),
    signMessage: (message) => wc.signMessage({ account: address, message }),
  };
}
