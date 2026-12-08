# ==============================================================================
# Dockerfile Unificado (Frontend React + Backend Express + PDFs + TUPA 2026)
# Listo para despliegue gratuito en Render.com (*.onrender.com), Railway o Koyeb
# ==============================================================================

FROM node:24-bookworm-slim AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
ARG VITE_DNIE_BRIDGE_URL=http://127.0.0.1:4789
ENV VITE_ENABLE_MOCKS=false \
    VITE_DNIE_BRIDGE_URL=${VITE_DNIE_BRIDGE_URL}
RUN npm run build

FROM node:24-bookworm-slim AS backend-builder
WORKDIR /app/backend
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ ca-certificates && rm -rf /var/lib/apt/lists/*
COPY backend/package*.json ./
RUN npm ci
COPY backend/ ./
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim AS production
WORKDIR /app/backend

ENV NODE_ENV=production \
    PORT=3000 \
    DB_POOL_MAX=5 \
    SERVE_STATIC_FRONTEND=true \
    DISABLE_EMBEDDED_VITE=true \
    ALLOW_INMEMORY_SESSION_IN_PROD=false \
    STORAGE_DRIVER=s3 \
    DISABLE_S3=false \
    SIGD_MIGRATION_PROFILE=PRODUCTION_2026_V1 \
    MIGRATE_ON_BOOT=true \
    SEED_DEMO_ON_BOOT=false \
    DEMO_QR_ENABLED=false \
    REFIRMA_EXIGIR_HTTPS=true \
    DNIE_ROOT_CA_FILE=/app/backend/src/assets/certs/reniec-iofe-ca.pem

COPY --from=backend-builder /app/backend/package*.json ./
COPY --from=backend-builder /app/backend/node_modules ./node_modules
COPY --from=backend-builder /app/backend/dist ./dist
COPY --from=backend-builder /app/backend/migraciones ./migraciones
COPY --from=backend-builder /app/backend/baselines ./baselines
COPY --from=backend-builder /app/backend/src/assets ./src/assets
COPY --from=backend-builder /app/backend/src/tools ./src/tools
COPY --from=frontend-builder /app/frontend/dist /app/frontend/dist

EXPOSE 3000

CMD ["node", "dist/src/server.js"]
