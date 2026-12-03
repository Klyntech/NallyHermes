#!/bin/sh
set -u

export SEARXNG_PORT=8080
export SEARXNG_BIND_ADDRESS=127.0.0.1
export GRANIAN_INTERFACE=wsgi
export GRANIAN_HOST=127.0.0.1
export GRANIAN_BLOCKING_THREADS=4
export GRANIAN_BLOCKING_THREADS_IDLE_TIMEOUT=5m
export GRANIAN_WORKERS_KILL_TIMEOUT=30s
export GRANIAN_WEBSOCKETS=false
export SEARXNG_LIMITER=false
export PYTHONPATH="/usr/local/searxng${PYTHONPATH:+:$PYTHONPATH}"

# Prefer system Python from the Playwright image (where deps were installed).
PYTHON_BIN="${PYTHON_BIN:-python3}"
if command -v python >/dev/null 2>&1; then
    PYTHON_BIN=python
fi

# Fail with a direct diagnostic if the Python 3.10 compatibility shim is not
# available to the worker environment.
"$PYTHON_BIN" -c 'import typing; assert hasattr(typing, "NotRequired"), "typing.NotRequired compatibility shim is unavailable"'

if [ -z "${SEARXNG_SECRET:-}" ]; then
    SEARXNG_SECRET=$("$PYTHON_BIN" -c 'import secrets; print(secrets.token_urlsafe(48))')
    export SEARXNG_SECRET
fi

SEARXNG_PID=
API_PID=

stop_children() {
    if [ -n "${API_PID:-}" ]; then
        kill -TERM "$API_PID" 2>/dev/null || true
    fi
    if [ -n "${SEARXNG_PID:-}" ]; then
        kill -TERM "$SEARXNG_PID" 2>/dev/null || true
    fi
}
trap stop_children INT TERM

start_searxng() {
    cd /usr/local/searxng || return 1
    if [ -x /usr/local/searxng/entrypoint.sh ]; then
        /usr/local/searxng/entrypoint.sh &
        SEARXNG_PID=$!
        return 0
    fi
    if [ -x /usr/local/searxng/.venv/bin/python ]; then
        /usr/local/searxng/.venv/bin/python -m searx.webapp &
        SEARXNG_PID=$!
        return 0
    fi
    echo "No SearXNG entrypoint found" >&2
    return 1
}

if ! start_searxng; then
    exit 1
fi

ready=0
attempt=0
while [ "$attempt" -lt 60 ]; do
    if "$PYTHON_BIN" -c "import urllib.request; request = urllib.request.Request('http://127.0.0.1:8080/healthz', headers={'X-Forwarded-For': '127.0.0.1', 'X-Real-IP': '127.0.0.1'}); urllib.request.urlopen(request, timeout=1)" >/dev/null 2>&1; then
        ready=1
        break
    fi
    if ! kill -0 "$SEARXNG_PID" 2>/dev/null; then
        echo "SearXNG exited before becoming healthy" >&2
        wait "$SEARXNG_PID" || true
        exit 1
    fi
    attempt=$((attempt + 1))
    sleep 1
done

if [ "$ready" -ne 1 ]; then
    echo "SearXNG did not become healthy within 60 seconds" >&2
    stop_children
    wait "$SEARXNG_PID" 2>/dev/null || true
    exit 1
fi

cd /app
"$PYTHON_BIN" -m uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-10000}" &
API_PID=$!

wait "$API_PID"
API_STATUS=$?
stop_children
wait "$SEARXNG_PID" 2>/dev/null || true
exit "$API_STATUS"
