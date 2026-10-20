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
RUN npm ci

FROM deps AS build
COPY . .
RUN npm run build && rm -rf .next/cache

FROM base AS runtime
ENV NODE_ENV=production
# The worker runs the TypeScript sources through tsx, so sources and dev tools stay in the image.
COPY --from=build --chown=node:node /app /app
# Database and WhatsApp session live here; mount a volume on it.
RUN mkdir -p /app/storage && chown node:node /app/storage
USER node
VOLUME /app/storage
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]
