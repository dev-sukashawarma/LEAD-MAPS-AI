# One image for both processes: the Next.js web app and the background worker.
FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# better-sqlite3 compiles natively when no prebuilt binary matches.
FROM base AS deps
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
# Builds run on the same small server as the live apps: lowest CPU priority, so the apps stay responsive.
RUN nice -n 19 npm ci

FROM deps AS build
COPY . .
# Cap the build's memory; two builds at once used to fill the server's RAM and freeze it.
ENV NODE_OPTIONS=--max-old-space-size=1536
RUN nice -n 19 npm run build && rm -rf .next/cache

FROM base AS runtime
ENV NODE_ENV=production
# The worker runs the TypeScript sources through tsx, so sources and dev tools stay in the image.
COPY --from=build --chown=node:node /app /app
# Database and WhatsApp session live here; mount a volume on it.
ENV DATABASE_PATH=/app/storage/leadmap.db \
    WA_SESSION_DIR=/app/storage/wa-session
RUN mkdir -p /app/storage && chown node:node /app/storage
USER node
VOLUME /app/storage
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
# Web app and worker together (docker-compose.yaml runs them as two services instead).
CMD ["node", "scripts/start.mjs"]
