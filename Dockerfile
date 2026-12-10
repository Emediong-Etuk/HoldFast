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
 && cp -r web/public web/.next/standalone/web/public
# Drop what the runtime does not need (tests, browsers, caches, contract build output).
RUN rm -rf web/.next/cache contracts/lib contracts/out contracts/cache web/e2e \
 && find . -name node_modules -prune -o -type d -name test -print | xargs rm -rf

FROM node:22-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 DATA_DIR=/data EVIDENCE_DIR=/app/evidence PORT=3000
WORKDIR /app
RUN useradd --uid 10001 --create-home holdfast && mkdir -p /data && chown holdfast /data
COPY --from=build --chown=holdfast /app /app
# Starts as root only to hand the mounted disk to `holdfast`, then drops privileges (scripts/entrypoint.sh).
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "/app/scripts/entrypoint.sh"]
