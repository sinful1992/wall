# syntax=docker/dockerfile:1
FROM node:24-alpine AS web
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npx vite build

FROM node:24-alpine
ENV NODE_ENV=production PORT=8226 STATIC_DIR=/app/public DATA_DIR=/data CONFIG=/config/config.yaml APK_DIR=/app/apk
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY backend/src ./src
COPY --from=web /src/frontend/dist ./public
# the signed tablet app + app.json from CI (apk/ holds only a README in a local build: no app offered)
COPY apk/ ./apk/
ARG VERSION=dev
ENV APP_VERSION=$VERSION
USER node
EXPOSE 8226
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- "http://127.0.0.1:${PORT:-8226}/healthz" >/dev/null || exit 1
CMD ["node", "src/index.js"]
