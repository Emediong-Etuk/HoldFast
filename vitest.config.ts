import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "keeper/test/**/*.test.ts", "agent/test/**/*.test.ts", "sim/test/**/*.test.ts", "web/test/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    pool: "forks",
  },
});
