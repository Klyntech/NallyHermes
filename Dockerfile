# ---- build ----
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
COPY tests ./tests
RUN npm run build

# ---- runtime ----
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    NALLPUTER_WORKSPACE=/data

# Minimal packages only; no recommends.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* ./
RUN npm install --ignore-scripts --omit=dev \
  && npm cache clean --force

COPY --from=build /app/dist ./dist

# Non-root operator identity (matches common K8s runAsUser patterns).
RUN useradd --create-home --uid 10001 --shell /usr/sbin/nologin nallputer \
  && mkdir -p /data/workspaces /data/sessions /data/audit \
  && chown -R nallputer:nallputer /app /data \
  && chmod 700 /data

USER 10001:10001
VOLUME ["/data"]
EXPOSE 10000

# tini as PID 1 for correct signal handling under Docker/K8s.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/src/cli.js", "--workspace", "/data", "--http"]

# Health: process must answer without auth.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||10000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
