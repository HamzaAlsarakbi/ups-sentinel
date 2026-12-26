# --- build stage ---
# server/package.json has no runtime dependencies and @sveltejs/adapter-node
# emits pure JS, so running the build stage natively on $BUILDPLATFORM builds
# linux/amd64 and linux/arm64 without emulating Vite 8 under QEMU.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
# Don't block on corepack's "about to download" prompt in non-interactive builds,
# and let `pnpm prune` remove node_modules without a TTY (CI=true).
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    CI=true
RUN corepack enable
# Copy package.json first so corepack resolves the pinned pnpm (packageManager
# field). .npmrc carries engine-strict and any install policy.
COPY package.json pnpm-lock.yaml .npmrc* ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && pnpm prune --prod

# --- runtime stage ---
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    DATA_DIR=/app/data
RUN mkdir -p /app/data
COPY --from=build /app/build ./build
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./
EXPOSE 3000
CMD ["node", "build"]
