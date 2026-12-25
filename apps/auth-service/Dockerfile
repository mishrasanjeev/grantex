FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
ENV NODE_ENV=production
# The pinned base image can lag Alpine security fixes; take the fixed
# busybox (CVE-2026-140044, CVE-2026-124747) and OpenSSL
# (CVE-2026-107494, CVE-2026-124709) builds so the container scan stays clean.
RUN apk upgrade --no-cache busybox busybox-binsh libcrypto3 libssl3 ssl_client
WORKDIR /app
COPY package.json package-lock.json ./
# The service runs with `node` only, so npm and npx (and the dependencies npm
# bundles) are removed from the runtime image once production modules are in.
# Optional typing peers of viem/ox also pull in the native TypeScript compiler;
# compilation belongs only in the builder stage.
RUN npm ci --omit=dev && npm cache clean --force \
  && rm -rf node_modules/typescript node_modules/@typescript \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
     /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /root/.npm
COPY --from=builder /app/dist ./dist
USER node
EXPOSE 3001
CMD ["node", "--import", "./dist/lib/tracing-preload.js", "dist/index.js"]
