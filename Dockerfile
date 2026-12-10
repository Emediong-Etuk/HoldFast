# Holdfast: web (Next.js standalone) + keeper in one image; they share a SQLite volume at /data.
# Secrets come only from the host's secret store at runtime; none is baked into the image.
FROM node:22-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ ca-certificates && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /app
COPY . .
# Public, non-secret build-time values only.
ARG NEXT_PUBLIC_AEVUM_RPC_URL=https://rpc-test.qday.info
ARG NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm install --frozen-lockfile
RUN pnpm --filter web build \
 && cp -r web/.next/static web/.next/standalone/web/.next/static \
 && cp -r web/public web/.next/standalone/web/public \
 && pnpm build:keeper

# Runtime: only the web app's standalone bundle (it carries its own node_modules, SQLite included),
# the keeper as one bundled file, the supervisor scripts and the evidence files. About 300 MB, not 2 GB.
FROM node:22-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 DATA_DIR=/data EVIDENCE_DIR=/app/evidence PORT=3000
WORKDIR /app
RUN useradd --uid 10001 --create-home holdfast && mkdir -p /data && chown holdfast /data
COPY --from=build --chown=holdfast /app/web/.next/standalone /app/web/.next/standalone
COPY --from=build --chown=holdfast /app/keeper/dist/keeper.mjs /app/keeper/dist/keeper.mjs
COPY --from=build --chown=holdfast /app/scripts/start-prod.mjs /app/scripts/entrypoint.sh /app/scripts/
COPY --from=build --chown=holdfast /app/evidence /app/evidence
# The keeper bundle leaves the native SQLite module external: point it at the copy in the web bundle.
RUN mkdir -p /app/keeper/dist/node_modules \
 && ln -s "$(ls -d /app/web/.next/standalone/node_modules/.pnpm/better-sqlite3@*/node_modules/better-sqlite3)" /app/keeper/dist/node_modules/better-sqlite3
# Starts as root only to hand the mounted disk to `holdfast`, then drops privileges (scripts/entrypoint.sh).
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "/app/scripts/entrypoint.sh"]
