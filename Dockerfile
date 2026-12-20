# Stage 1: Build frontend static bundle and standalone Node.js server
FROM node:24-slim AS builder

WORKDIR /app
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY index.html vite.config.ts tsconfig.json tsconfig.app.json tsconfig.worker.json tsconfig.server.json ./
COPY shared ./shared
COPY src ./src
COPY worker ./worker
COPY server ./server

RUN pnpm build:node

# Stage 2: Minimal production runtime (zero node_modules, built-in node:sqlite)
FROM node:24-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DATA_DIR=/data
ENV SYNC_INTERVAL_SECONDS=300

COPY --from=builder /app/dist/client ./dist/client
COPY --from=builder /app/dist/server/index.mjs ./dist/server/index.mjs
COPY migrations ./migrations

RUN mkdir -p /data && chown -R node:node /app /data

USER node

VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1 || exit 1

CMD ["node", "--use-env-proxy", "dist/server/index.mjs"]
