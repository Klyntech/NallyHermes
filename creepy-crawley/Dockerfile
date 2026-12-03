# =============================================================================
# Nally Creepy Crawley
# FastAPI + Playwright on official Playwright Python image (Ubuntu jammy)
# SearXNG copied from official image for loopback search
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

FROM mcr.microsoft.com/playwright/python:v1.48.0-jammy
USER root

COPY --from=lightpanda /usr/local/bin/lightpanda /usr/local/bin/lightpanda

WORKDIR /app
COPY requirements.txt /app/requirements.txt
COPY searxng/requirements.txt /tmp/searxng-requirements.txt
COPY searxng/requirements-server.txt /tmp/searxng-requirements-server.txt

# This image ships Python + pip but not ensurepip/venv. Install API deps
# system-wide into /usr/local and reuse the preinstalled Chromium.
RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir -r /app/requirements.txt \
    && pip install --no-cache-dir -r /tmp/searxng-requirements.txt -r /tmp/searxng-requirements-server.txt \
    && playwright install chromium

# Copy only the SearXNG application and container support files. The official
# image's virtualenv is built for a different Python ABI and cannot be reused
# in the Playwright image.
COPY --from=searxng_src /usr/local/searxng/searx /usr/local/searxng/searx
COPY --from=searxng_src /usr/local/searxng/entrypoint.sh /usr/local/searxng/entrypoint.sh
COPY --from=searxng_src /usr/local/searxng/settings.template.yml /usr/local/searxng/settings.template.yml
COPY searxng/tomllib.py /usr/local/searxng/tomllib.py
COPY searxng/sitecustomize.py /usr/local/searxng/sitecustomize.py

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl libxml2 libxslt1.1 \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /etc/searxng /var/cache/searxng \
    && groupadd --system --gid 977 searxng \
    && useradd --system --uid 977 --gid searxng --home-dir /usr/local/searxng --no-create-home searxng \
    && sed -i 's#exec /usr/local/searxng/.venv/bin/granian#exec granian#' /usr/local/searxng/entrypoint.sh \
    && command -v granian

COPY searxng/settings.yml /etc/searxng/settings.yml
COPY searxng/limiter.toml /etc/searxng/limiter.toml
COPY app ./app
COPY start.sh /usr/local/bin/start-nally.sh
RUN chmod 0755 /usr/local/bin/start-nally.sh

# The SearXNG entrypoint is copied from the official image, so the source
# image's ENV metadata is not inherited. Keep its required path variables
# explicit; entrypoint.sh uses them with `set -u`.
ENV __SEARXNG_VERSION="embedded" \
    __SEARXNG_CONFIG_PATH="/etc/searxng" \
    __SEARXNG_DATA_PATH="/var/cache/searxng" \
    __SEARXNG_SETTINGS_PATH="/etc/searxng/settings.yml" \
    PYTHONPATH="/usr/local/searxng" \
    SEARXNG_PORT=8080 \
    SEARXNG_BIND_ADDRESS=127.0.0.1 \
    GRANIAN_INTERFACE=wsgi \
    GRANIAN_HOST=127.0.0.1 \
    GRANIAN_BLOCKING_THREADS=4 \
    GRANIAN_BLOCKING_THREADS_IDLE_TIMEOUT=5m \
    GRANIAN_WORKERS_KILL_TIMEOUT=30s \
    GRANIAN_WEBSOCKETS=false \
    LIGHTPANDA_BIN=/usr/local/bin/lightpanda \
    LIGHTPANDA_ENABLED=false \
    LIGHTPANDA_WAIT_MS=1000 \
    PLAYWRIGHT_ENABLED=false

EXPOSE 10000
ENTRYPOINT ["/usr/local/bin/start-nally.sh"]
