FROM node:26-trixie AS builder

COPY --from=ghcr.io/pnpm/pnpm:12.18.0 /opt/pnpm /opt/pnpm
RUN ln -s /opt/pnpm/pnpm /usr/local/bin/pnpm

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY frontend/package.json ./frontend/
COPY backend/package.json ./backend/
COPY e2e/package.json ./e2e/

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm i --frozen-lockfile --store-dir /pnpm/store

COPY . .
RUN cd backend && node --run build && cd ../frontend && node --run build

# Package only the SQLite binary for this image's architecture.
RUN sqlite_prebuild="dist/prebuilds/linux-$(node -p 'process.arch').node" \
    && test -f "$sqlite_prebuild" \
    && find dist/prebuilds -type f ! -path "$sqlite_prebuild" -delete \
    && find dist/bin -type f -name '*.map' -delete \
    && mkdir /tmp/runtime-data \
    && printf '%s\n' '{ "type": "module" }' > dist/package.json

FROM gcr.io/distroless/nodejs26-debian13:nonroot

ENV NODE_ENV=production PATH="/nodejs/bin:${PATH}"

# Keep the node account and its UID/GID for existing data mounts.
COPY --from=builder /etc/passwd /etc/group /etc/
COPY --from=builder --chown=node:node /home/node /home/node
COPY --from=builder /app/dist/ /app/
COPY --from=builder --chown=node:node /tmp/runtime-data /app/data
WORKDIR /app
USER node

EXPOSE 8787

CMD ["--no-experimental-webstorage", "./bin/app.js"]
