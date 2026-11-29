# syntax=docker/dockerfile:1
# quantdesk-console image: the Next.js standalone server, non-root (uid 10011), nothing else. No tests, no fixtures,
# no key: the console's key arrives as a mounted file (/run/secrets/qd_console_key). The root filesystem is read-only
# at run time; the only writable places are the tmpfs mounts the compose file gives (/tmp, /app/.next/cache).

FROM node:22.22-alpine@sha256:e58326d0d441090181ac150dc2078d3e2cf6a0d42e809aebba3ef5880935ffdd AS build
WORKDIR /src
RUN npm install --global --no-fund --no-audit pnpm@12.23.0
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
ARG BUILD_SHA=""
ENV BUILD_SHA=${BUILD_SHA} NEXT_TELEMETRY_DISABLED=1
RUN pnpm build

FROM node:22.22-alpine@sha256:e58326d0d441090181ac150dc2078d3e2cf6a0d42e809aebba3ef5880935ffdd
# Security updates for the final image (Alpine base).
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
# The runtime needs only node: the base image's npm, corepack and yarn (with their own dependencies) are not shipped.
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 TZ=UTC
WORKDIR /app
COPY --from=build /src/.next/standalone ./
COPY --from=build /src/.next/static ./.next/static
COPY --from=build /src/public ./public
COPY --from=build /src/contracts ./contracts
COPY --from=build /src/CORE_SHA ./CORE_SHA
# The cache directory is a tmpfs at run time (owned by the app's uid there); it exists here so a plain `docker run` works too.
RUN mkdir -p /app/.next/cache && chown -R 10011:10011 /app/.next/cache
USER 10011:10011
EXPOSE 3000
# /api/livez answers for this process only: it never touches the api or the key.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/livez').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server.js"]
