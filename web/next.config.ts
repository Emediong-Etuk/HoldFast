import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  // Workspace packages ship TypeScript source.
  transpilePackages: ["@aevum-kit/aevum", "@holdfast/quotes", "@holdfast/finality", "@holdfast/server", "@holdfast/agent"],
  serverExternalPackages: ["better-sqlite3", "pino", "undici"],
  outputFileTracingRoot: new URL("..", import.meta.url).pathname,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
        ],
      },
    ];
  },
};

export default config;
