import pino from "pino";

/** Structured JSON logs. Never log keys, signatures of other people's authorizations in full, or IPs. */
export const log = pino({
  level: process.env.LOG_LEVEL ?? "info",
  base: { app: "holdfast" },
  redact: { paths: ["*.privateKey", "*.signature", "*.secret", "privateKey", "secret"], censor: "[redacted]" },
});
