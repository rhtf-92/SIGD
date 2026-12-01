# ==============================================================================
# Dockerfile Unificado (Frontend React + Backend Express + PDFs + TUPA 2026)
# Listo para despliegue gratuito en Render.com (*.onrender.com), Railway o Koyeb
# ==============================================================================

FROM node:24-bookworm-slim AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
ENV VITE_ENABLE_MOCKS=false
RUN npm run build

FROM node:24-bookworm-slim AS backend-builder
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci
COPY backend/ ./
RUN npm run build

FROM node:24-bookworm-slim AS production
WORKDIR /app/backend

ENV NODE_ENV=production \
    PORT=3000 \
    SERVE_STATIC_FRONTEND=true \
    DISABLE_EMBEDDED_VITE=true \
    ALLOW_INMEMORY_SESSION_IN_PROD=true \
    STORAGE_DRIVER=local \
    DISABLE_S3=true \
    MIGRATE_ON_BOOT=true \
    SEED_DEMO_ON_BOOT=true \
    DEMO_QR_ENABLED=true \
    REFIRMA_EXIGIR_HTTPS=false

COPY --from=backend-builder /app/backend/package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=backend-builder /app/backend/dist ./dist
COPY --from=backend-builder /app/backend/migraciones ./migraciones
COPY --from=backend-builder /app/backend/src/assets ./src/assets
COPY --from=frontend-builder /app/frontend/dist /app/frontend/dist

EXPOSE 3000

CMD ["node", "dist/src/server.js"]
