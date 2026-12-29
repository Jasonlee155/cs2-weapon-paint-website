# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS base
WORKDIR /app
RUN npm install -g pnpm@10.33.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY frontend/package.json ./frontend/

FROM base AS dependencies
RUN --mount=type=cache,id=pnpm,target=/store pnpm install --store-dir /store --frozen-lockfile

FROM base AS production-dependencies
RUN --mount=type=cache,id=pnpm,target=/store pnpm install --store-dir /store --frozen-lockfile --prod --filter .

# Application edits do not invalidate the catalog or re-download game images.
FROM dependencies AS mirror
COPY scripts/mirror-images.mjs ./scripts/
COPY frontend/public/data/*_en.json ./frontend/public/data/
ARG WP_SKIP_IMAGE_MIRROR=0
RUN mkdir -p frontend/public/img && if [ "$WP_SKIP_IMAGE_MIRROR" != 1 ]; then pnpm images:mirror && pnpm images:check; fi

FROM dependencies AS web
COPY frontend ./frontend
COPY scripts/catalog.mjs ./scripts/
COPY --from=mirror /app/frontend/public/data/ ./frontend/public/data/
ARG VITE_WP3D_ASSET_BASE
RUN pnpm build:web

FROM dependencies AS api
COPY api ./api
COPY tsconfig.json ./
RUN pnpm build:api

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=mirror /app/frontend/public/img/ ./dist/img/
COPY --from=web /app/dist/ ./dist/
COPY --from=api /app/build/ ./build/
COPY package.json ./
COPY scripts/init-db.mjs ./scripts/
COPY api/schema.sql api/mysql-options.js ./api/
USER node
EXPOSE 8080
CMD ["node", "build/node.js"]
