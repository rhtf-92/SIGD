# =============================================================================
# SIGD-RENATO — Dockerfile Multi-Stage para Render (Dominio único HTTPS)
# Compila Frontend (Vite/React) + Backend (Express/TypeScript) en una sola imagen.
# =============================================================================

# Etapa 1: Compilación del Frontend SPA (mismo origen HTTPS -> VITE_API_BASE_URL="")
FROM node:24-bookworm-slim AS frontend-builder
WORKDIR /app/frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY frontend/ ./
ARG VITE_API_BASE_URL=""
ARG VITE_ENABLE_MOCKS="false"
ARG VITE_STORAGE_PUBLIC_ORIGIN=""
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
ENV VITE_ENABLE_MOCKS=${VITE_ENABLE_MOCKS}
ENV VITE_STORAGE_PUBLIC_ORIGIN=${VITE_STORAGE_PUBLIC_ORIGIN}

RUN npm run build

# Etapa 2: Compilación del Backend TypeScript
FROM node:24-bookworm-slim AS backend-builder
WORKDIR /app/backend

COPY backend/package.json backend/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY backend/tsconfig.json backend/tsconfig.build.json ./
COPY backend/src ./src
RUN npm run build

# Etapa 3: Runtime mínimo de producción (Express API + Frontend SPA + Migraciones + OpenSSL PAdES)
FROM node:24-bookworm-slim AS runtime
WORKDIR /app/backend

RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && openssl version

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=10000
ENV OPENSSL_BIN=/usr/bin/openssl
ENV VITE_AUTOSTART=false
ENV SERVE_FRONTEND_STATIC=true
ENV FRONTEND_DIST_DIR=/app/frontend/dist
ENV MIGRATIONS_DIR=/app/backend/migraciones
ENV MIGRATE_ON_BOOT=true
ENV MIGRATE_ALLOW_MANAGED_DB=true
ENV EMAIL_PROVIDER=gmail_api

COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY --from=backend-builder /app/backend/dist ./dist
COPY backend/migraciones ./migraciones
COPY backend/data ./data
COPY backend/carga_tupa_suiza_2026.sql ./carga_tupa_suiza_2026.sql
COPY --from=frontend-builder /app/frontend/dist /app/frontend/dist

RUN chown -R node:node /app
USER node

EXPOSE 10000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 10000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/src/server.js"]
