FROM --platform=$BUILDPLATFORM ghcr.io/pnpm/pnpm:12.31.0 AS pnpm

FROM --platform=$BUILDPLATFORM node:26-trixie AS builder

COPY --from=pnpm /opt/pnpm /opt/pnpm
RUN ln -s /opt/pnpm/pnpm /usr/local/bin/pnpm

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY frontend/package.json ./frontend/
COPY backend/package.json ./backend/
COPY e2e/package.json ./e2e/

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm i --frozen-lockfile --store-dir /pnpm/store

COPY . .
RUN (cd backend && node --run build) \
    && (cd frontend && node --run build) \
    && find dist/bin -type f -name '*.map' -delete \
    && mkdir /tmp/runtime-data \
    && printf '%s\n' '{ "type": "module" }' > dist/package.json

FROM builder AS package
ARG TARGETARCH

# Package only the SQLite binary for this image's architecture.
RUN case "$TARGETARCH" in \
      amd64) node_arch=x64 ;; \
      arm64) node_arch=arm64 ;; \
      *) echo "Unsupported TARGETARCH: $TARGETARCH" >&2; exit 1 ;; \
    esac \
    && sqlite_prebuild="dist/prebuilds/linux-${node_arch}.node" \
    && test -f "$sqlite_prebuild" \
    && find dist/prebuilds -type f ! -path "$sqlite_prebuild" -delete

FROM gcr.io/distroless/nodejs26-debian13:nonroot

ENV NODE_ENV=production PATH="/nodejs/bin:${PATH}"

# Keep the node account and its UID/GID for existing data mounts.
COPY --from=builder /etc/passwd /etc/group /etc/
COPY --from=builder --chown=node:node /home/node /home/node
COPY --from=package /app/dist/ /app/
COPY --from=builder --chown=node:node /tmp/runtime-data /app/data
WORKDIR /app
USER node

EXPOSE 8787

# Distroless has no shell, so this must stay in exec form.
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
    CMD ["/nodejs/bin/node", "./bin/healthcheck.js"]

CMD ["--no-experimental-webstorage", "./bin/app.js"]
