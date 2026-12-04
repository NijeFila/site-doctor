# syntax=docker/dockerfile:1
# Site Doctor server with the web UI. Build: docker build -t site-doctor .
# Run:   docker run -p 8080:8080 -v site-doctor-data:/data site-doctor

FROM node:24.13.0-bookworm-slim@sha256:4660b1ca8b28d6d1906fd644abe34b2ed81d15434d26d845ef0aced307cf4b6f AS build
WORKDIR /src
RUN npm install --global pnpm@9.15.9
# Manifests first, so dependency installation is cached until they change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/node/package.json packages/node/
COPY packages/cli/package.json packages/cli/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
RUN pnpm install --frozen-lockfile
COPY packages packages
RUN pnpm --filter @site-doctor/core --filter @site-doctor/node --filter @site-doctor/server --filter @site-doctor/web build \
 && pnpm --filter @site-doctor/server deploy --prod /out \
 && cp -r packages/web/dist /out/public

FROM node:24.13.0-bookworm-slim@sha256:4660b1ca8b28d6d1906fd644abe34b2ed81d15434d26d845ef0aced307cf4b6f
ENV NODE_ENV=production \
    SITE_DOCTOR_HOST=0.0.0.0 \
    SITE_DOCTOR_PORT=8080 \
    SITE_DOCTOR_DATA_DIR=/data \
    SITE_DOCTOR_VANTAGE=docker
WORKDIR /app
COPY --from=build /out /app
COPY LICENSE NOTICE THIRD_PARTY_NOTICES.md /app/
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--disable-warning=ExperimentalWarning", "bin/site-doctor-server.js"]
