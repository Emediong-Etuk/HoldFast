"use client";
import { createContext, useContext, type ReactNode } from "react";
import type { PublicConfig } from "../publicConfig";

const Ctx = createContext<PublicConfig | null>(null);
export function ConfigProvider({ value, children }: { value: PublicConfig | null; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useConfig(): PublicConfig | null {
  return useContext(Ctx);
}
export function useExplorer() {
  const c = useConfig();
  const base = c?.explorer ?? "https://explorer-test.qday.info";
  return {
    tx: (h: string) => `${base}/tx/${h}`,
    address: (a: string) => `${base}/address/${a}`,
    block: (b: number | string | bigint) => `${base}/block/${b}`,
  };
}
