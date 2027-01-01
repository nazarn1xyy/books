# syntax=docker/dockerfile:1
FROM node:24-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN npm ci --workspace @libify/api --include-workspace-root
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm run build -w @libify/api

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
# argon2 and sharp are native, so they stay outside the bundle. Copy them from the build stage,
# which installed the exact lockfile versions for this same platform (alpine/musl).
COPY --from=build /repo/node_modules/@node-rs ./node_modules/@node-rs
COPY --from=build /repo/node_modules/@img ./node_modules/@img
COPY --from=build /repo/node_modules/sharp ./node_modules/sharp
COPY --from=build /repo/node_modules/detect-libc ./node_modules/detect-libc
COPY --from=build /repo/apps/api/dist ./dist
# Fail the build, not the server, when a native module is missing or a bundle does not parse.
RUN node -e "require('sharp'); require('@node-rs/argon2')" && for f in dist/*.js; do node --check "$f" || exit 1; done
COPY --from=build /repo/apps/api/drizzle ./drizzle
# A volume mounted here inherits this owner, so the unprivileged user can write to it.
RUN mkdir -p /data/books && chown node:node /data/books
ENV BOOK_CACHE_DIR=/data/books
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "--max-old-space-size=96", "dist/server.js"]
