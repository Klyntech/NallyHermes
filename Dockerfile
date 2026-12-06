# ---- build ----
# Compile TypeScript. DevDependencies only (typescript, @types/node, tsx).
FROM node:22-bookworm-slim AS build
WORKDIR /app

# Force the public registry. Render (and some CI) inject a private npm mirror
# that times out; the lockfile must also use registry.npmjs.org resolved URLs.
ENV npm_config_registry=https://registry.npmjs.org/
ENV NPM_CONFIG_FETCH_RETRIES=5
ENV NPM_CONFIG_FETCH_RETRY_MINTIMEOUT=20000
ENV NPM_CONFIG_FETCH_RETRY_MAXTIMEOUT=120000

COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --include=dev

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ---- runtime ----
# Zero production npm dependencies — only Node stdlib + compiled dist.
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    NALLPUTER_WORKSPACE=/data

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*

# Metadata only (version for /health). No npm install — nothing to install.
COPY package.json ./
COPY --from=build /app/dist ./dist

RUN useradd --create-home --uid 10001 --shell /usr/sbin/nologin nallputer \
  && mkdir -p /data/workspaces /data/sessions /data/audit \
  && chown -R nallputer:nallputer /app /data \
  && chmod 700 /data

USER 10001:10001
VOLUME ["/data"]
EXPOSE 10000

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/src/cli.js", "--workspace", "/data", "--http"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||10000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
