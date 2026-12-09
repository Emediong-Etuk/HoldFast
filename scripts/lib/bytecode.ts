/** Compare on-chain runtime code with the local build, masking immutables and the CBOR metadata tail. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Hex } from "viem";
import { ROOT } from "./env";

interface Artifact {
  abi?: Array<{ type: string; name?: string }>;
  deployedBytecode: { object: Hex; immutableReferences?: Record<string, Array<{ start: number; length: number }>> };
  metadata?: { compiler?: { version?: string } };
}

export function loadArtifact(name = "HoldfastEscrow"): Artifact {
  return JSON.parse(readFileSync(resolve(ROOT, `contracts/out/${name}.sol/${name}.json`), "utf8"));
}

function stripMetadata(hex: string): string {
  // Solidity appends CBOR metadata; its length is in the last 2 bytes.
  const len = parseInt(hex.slice(-4), 16);
  return hex.slice(0, hex.length - (len + 2) * 2);
}

export function compareRuntime(onchain: Hex, a: Artifact = loadArtifact()) {
  const local = a.deployedBytecode.object.slice(2).toLowerCase();
  const chain = onchain.slice(2).toLowerCase();
  if (local.length !== chain.length) return { matches: false, reason: `length differs: local ${local.length / 2} vs chain ${chain.length / 2} bytes` };
  const mask = (h: string) => {
    let s = h;
    for (const refs of Object.values(a.deployedBytecode.immutableReferences ?? {}))
      for (const r of refs) s = s.slice(0, r.start * 2) + "00".repeat(r.length) + s.slice((r.start + r.length) * 2);
    return stripMetadata(s);
  };
  const ml = mask(local);
  const mc = mask(chain);
  const metadataEqual = local.slice(ml.length) === chain.slice(mc.length);
  return { matches: ml === mc, metadataEqual, reason: ml === mc ? (metadataEqual ? "identical (immutables masked)" : "identical code; metadata hash differs") : "code differs", compiler: a.metadata?.compiler?.version };
}
