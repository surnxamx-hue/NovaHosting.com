# =============================================================================
# NOVA Hosting Control Plane — Multi-stage Production Dockerfile
# Node.js 24 (has built-in node:sqlite) + React/Vite SPA
# =============================================================================
FROM node:24-bookworm-slim AS builder

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY package.json bun.lock* package-lock.json* ./
RUN if [ -f bun.lock ]; then \
      npm install -g bun && bun install --frozen-lockfile --production=false; \
    else \
      npm ci --legacy-peer-deps || npm install --legacy-peer-deps; \
    fi

COPY . .

ENV NODE_ENV=production
RUN npm run build

# -----------------------------------------------------------------------------
FROM node:24-bookworm-slim AS runtime

LABEL org.opencontainers.image.title="NOVA Hosting Control Plane" \
      org.opencontainers.image.description="Multi-node web hosting control plane (Express + React + SQLite)" \
      org.opencontainers.image.vendor="NOVA Hosting"

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    tini \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 nova \
    && useradd --uid 10001 --gid nova --shell /usr/sbin/nologin --create-home nova

COPY --from=builder /app/package.json /app/package.json
COPY --from=builder /app/node_modules /app/node_modules
COPY --from=builder /app/dist /app/dist
COPY --from=builder /app/server.ts /app/server.ts
COPY --from=builder /app/src /app/src
COPY --from=builder /app/tsconfig.json /app/tsconfig.json
COPY --from=builder /app/vite.config.ts /app/vite.config.ts
COPY --from=builder /app/index.html /app/index.html

RUN mkdir -p /data/storage /data/tenants /data/backups /data/certs \
    && chown -R nova:nova /app /data

ENV NODE_ENV=production \
    PORT=3000 \
    APP_URL=http://localhost:3000 \
    NOVA_DB_PATH=/data/storage/nova_control_plane.db \
    NOVA_TENANTS_ROOT=/data/tenants \
    NOVA_BACKUPS_ROOT=/data/backups \
    NOVA_CERTS_ROOT=/data/certs \
    HOST=0.0.0.0

USER nova
EXPOSE 3000

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["npx", "tsx", "server.ts"]
