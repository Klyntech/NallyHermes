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

# This image ships Python + pip but not ensurepip/venv. Install API deps
# system-wide into /usr/local and reuse the preinstalled Chromium.
RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir -r /app/requirements.txt \
    && playwright install chromium

# SearXNG application tree (search backend)
COPY --from=searxng_src /usr/local/searxng /usr/local/searxng
# Keep the runtime virtualenv explicit: the copied entrypoint invokes
# /usr/local/searxng/.venv/bin/granian directly.
COPY --from=searxng_src /usr/local/searxng/.venv /usr/local/searxng/.venv

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl libxml2 libxslt1.1 \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /etc/searxng /var/cache/searxng \
    && groupadd --system --gid 977 searxng \
    && useradd --system --uid 977 --gid searxng --home-dir /usr/local/searxng --no-create-home searxng \
    && test -x /usr/local/searxng/.venv/bin/granian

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
    SEARXNG_PORT=8080 \
    SEARXNG_BIND_ADDRESS=127.0.0.1 \
    GRANIAN_HOST=127.0.0.1 \
    LIGHTPANDA_BIN=/usr/local/bin/lightpanda \
    LIGHTPANDA_ENABLED=false \
    LIGHTPANDA_WAIT_MS=1000 \
    PLAYWRIGHT_ENABLED=false

EXPOSE 10000
ENTRYPOINT ["/usr/local/bin/start-nally.sh"]
