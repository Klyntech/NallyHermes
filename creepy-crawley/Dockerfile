# =============================================================================
# Nally Creepy Crawley
# SearXNG (official image) + FastAPI/Playwright (Debian Playwright image)
# =============================================================================

FROM searxng/searxng:latest AS searxng_src

FROM ubuntu:24.04 AS lightpanda
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && curl -fL --retry 3 \
       https://github.com/lightpanda-io/browser/releases/download/nightly/lightpanda-x86_64-linux \
       -o /usr/local/bin/lightpanda \
    && chmod 0755 /usr/local/bin/lightpanda

# Debian/Ubuntu Playwright base: compilers, Chromium, matching Python
FROM mcr.microsoft.com/playwright/python:v1.48.0-jammy
USER root

# Optional Lightpanda binary
COPY --from=lightpanda /usr/local/bin/lightpanda /usr/local/bin/lightpanda

# API virtualenv on this image's Python (has wheels + can build greenlet)
WORKDIR /app
COPY requirements.txt /app/requirements.txt
RUN python -m venv /opt/api-venv \
    && /opt/api-venv/bin/pip install --no-cache-dir --upgrade pip \
    && /opt/api-venv/bin/pip install --no-cache-dir -r /app/requirements.txt \
    && /opt/api-venv/bin/playwright install chromium

# Copy SearXNG tree from official image. Runtime libs from Void may be missing;
# we also need a way to start SearXNG. Prefer the embedded entrypoint if dynamic
# linker allows; otherwise start.py fallback is attempted in start.sh.
COPY --from=searxng_src /usr/local/searxng /usr/local/searxng

# Minimal runtime deps sometimes required by copied searxng bits (best-effort)
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        libxml2 \
        libxslt1.1 \
    && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /etc/searxng /var/cache/searxng
COPY searxng/settings.yml /etc/searxng/settings.yml
COPY searxng/limiter.toml /etc/searxng/limiter.toml
COPY app ./app
COPY start.sh /usr/local/bin/start-nally.sh
RUN chmod 0755 /usr/local/bin/start-nally.sh

ENV PATH="/opt/api-venv/bin:/usr/local/searxng/.venv/bin:$PATH" \
    SEARXNG_PORT=8080 \
    SEARXNG_BIND_ADDRESS=127.0.0.1 \
    GRANIAN_HOST=127.0.0.1 \
    LIGHTPANDA_BIN=/usr/local/bin/lightpanda \
    LIGHTPANDA_ENABLED=false \
    LIGHTPANDA_WAIT_MS=1000 \
    PLAYWRIGHT_ENABLED=false

EXPOSE 10000
ENTRYPOINT ["/usr/local/bin/start-nally.sh"]
