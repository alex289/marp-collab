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
    && printf '%s\n' '{ "type": "module" }' > dist/package.json

FROM cgr.dev/chainguard/wolfi-base:latest@sha256:2e22ccbdda930c47e6b315a6a41a7480c595fc0a0ddfadda0fad58b1edb86e54 AS runtime-files

# Install into a separate root so the shell and package manager stay in this stage.
RUN apk --root /runtime --repositories-file /etc/apk/repositories \
        --keys-dir /etc/apk/keys --initdb --no-cache --no-scripts \
        add wolfi-baselayout nodejs-26-minimal ca-certificates-bundle tzdata \
    && install -d /runtime/app \
    && install -d -o 1000 -g 1000 /runtime/app/data /runtime/home/node \
    && install -d -m 1777 /runtime/tmp \
    && printf '%s\n' 'node:x:1000:1000::/home/node:/sbin/nologin' >> /runtime/etc/passwd \
    && printf '%s\n' 'node:x:1000:' >> /runtime/etc/group

FROM scratch

COPY --from=runtime-files /runtime/ /
COPY --from=builder /app/dist/ /app/
WORKDIR /app
ENV NODE_ENV=production PATH=/usr/bin HOME=/home/node
USER 1000:1000

EXPOSE 8787

ENTRYPOINT ["/usr/bin/node"]
CMD ["--no-experimental-webstorage", "./bin/app.js"]
