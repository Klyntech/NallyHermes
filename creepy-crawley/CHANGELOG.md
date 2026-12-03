## [0.6.10] — 2026-12-03

### Added
- **Google** search provider (organic results) via **Serper** (`SERPER_API_KEY`) or **Google Programmable Search** (`GOOGLE_CSE_API_KEY` + `GOOGLE_CSE_CX`).
- Default `SEARCH_PROVIDERS` includes `google` (skipped automatically when no key is set).

### Changed
- In-app version string aligned to **0.6.9** (health/metrics/root).

# Changelog

All notable changes to **Nally Creepy Crawley** are documented here.  
Dates are UTC commit days on branch `NallyCreepyCrawley`.

## [0.7.0] — 2026-12-03

### Added
- **`GET /v1/agent-manual`** — machine-readable tool manual for models (purpose, auth, when_to_use, args, examples)
- Rich OpenAPI field descriptions and route summaries on search/scrape/crawl/browse
- Root payload links to `agent_manual`, `openapi`, and service purpose

### Changed
- FastAPI app description rewritten as an agent-facing contract (source material only, not an answer engine)

## [0.6.9] — 2026-12-03

### Added
- Persisted authenticated Playwright browser tabs for up to six hours per
  returned `session_id`, allowing multi-request flows such as login and
  verification.
- Added automatic expiry, bounded session eviction, and shutdown cleanup so
  browser contexts do not remain open indefinitely.

## [0.6.8] — 2026-12-03

### Fixed
- Capped Granian's blocking thread pool at four threads and disabled
  unsupported WSGI websockets to avoid excessive-thread warnings.
- Added proxy headers to the internal SearXNG health probe so bot-detection
  does not report missing client-IP headers during readiness checks.
- Added the `PySocks` optional dependency for clean urllib3 startup behavior.

### Notes
- Optional `ahmia` and `torch` engine registration messages remain non-fatal;
  both engines are disabled and are not used by the service.

## [0.6.7] — 2026-12-03

### Fixed
- Forced Granian's `wsgi` interface for the Flask-based SearXNG application;
  the default RSGI interface passed `RSGIHTTPScope` objects to Flask and
  prevented the health check from becoming ready.

## [0.6.6] — 2026-12-03

### Fixed
- Explicitly exports `/usr/local/searxng` through `PYTHONPATH` so Granian
  worker processes load the Python 3.10 compatibility shim.
- Added a startup assertion with a direct diagnostic when the typing shim is
  unavailable.

### Notes
- The SQLite multi-thread-mode messages emitted by SearXNG are non-fatal
  compatibility diagnostics; the service uses a single Granian worker and
  continues startup after them.

## [0.6.5] — 2026-12-03

### Fixed
- Added a Python 3.10 `typing` compatibility shim for SearXNG's use of
  `typing.NotRequired` and `typing.Required`, which are native only in Python
  3.11 and newer.

## [0.6.4] — 2026-12-03

### Fixed
- Added the `tomli` backport and a `tomllib` compatibility shim so SearXNG's
  bot-detection configuration loads on the Playwright Jammy image's Python
  3.10 runtime.

## [0.6.3] — 2026-12-03

### Fixed
- Replaced the incompatible SearXNG virtualenv copied from the official image
  with native installation of SearXNG's pinned dependencies and Granian in the
  Playwright image's Python environment.
- Updated the embedded SearXNG entrypoint to launch the native `granian`
  executable, fixing the runtime `granian: not found` failure caused by the
  source image's Python ABI.

## [0.6.2] — 2026-12-03

### Fixed
- Made the embedded SearXNG runtime self-contained by explicitly copying its
  `.venv` and recreating the expected `searxng:searxng` runtime account.
  This fixes startup failures where `granian` was missing and ownership checks
  reported an invalid user in the Playwright-based final image.

## [0.6.1] — 2026-12-03

### Fixed
- Restored the SearXNG entrypoint environment variables that are lost when
  the official SearXNG filesystem is copied into the Playwright image.
  This prevents startup failures caused by unset `__SEARXNG_VERSION` and
  `__SEARXNG_CONFIG_PATH` variables.

### Verification
- Active Render service: `https://nallycreepycrawley.onrender.com`
  (`NICKEL_SEARCH_URL`), verified with authenticated `GET /health` and
  `POST /v1/search` requests; both returned HTTP 200.
- `https://creepcrawley.onrender.com` returned HTTP 404 and is not currently
  serving this API.

## [0.6.0] — 2026-12-03

### Added
- Bounded **Playwright** browser automation (`POST /v1/browse`)
  - Actions: `goto`, `click`, `type`, `press`, `wait`, `wait_ms`, `extract`, `screenshot`
  - Tab control: `new_tab`, `switch_tab`, `close_tab` (max 3 tabs)
  - SSRF-safe public URL checks; action/timeout/size caps
- `PLAYWRIGHT_ENABLED` env flag (default off)
- `GET /` service info route (avoids bare 404s behind Render health checks)
- `searxng/limiter.toml` placeholder to silence missing-config warnings

### Fixed
- Docker build: install `g++` / build tools so `greenlet` (Playwright dep) compiles on Python 3.14
- SearXNG optional engines `ahmia` / `torch` disabled to stop load errors

### Infrastructure
- Dockerfile installs Chromium for Playwright; purges compilers after build to limit image bloat

## [0.5.0] — 2026-12-03

### Added
- **Hybrid multi-provider search**: SearXNG + **Tavily** + **Exa** in parallel
- `SEARCH_PROVIDERS`, `TAVILY_API_KEY`, `EXA_API_KEY`
- Response fields: `providers_used`, per-result `provider`

### Fixed
- `SEARCH_PROVIDERS` stored as string (stops Pydantic Settings 500s on comma-separated env values)
- Empty search responses are **not** cached (faster recovery when a backend is empty)
- SearXNG `general.contact_url` set so Wikipedia / Wikidata / OSM engines register
- Removed incomplete engine overrides that broke general search (e.g. Invidious schema errors)

## [0.4.0] — 2026-12-03

### Added
- Agent-oriented search controls:
  - `time_range` (day/week/month/year)
  - `prefer_text` / `exclude_video`
  - `boost_domains` / `demote_domains`
  - `relevance_mode` (`balanced` | `strict`)
  - `research_mode` (multi-query expand + merge)
- Modular `ranking.py` + `models.py`
- Guaranteed non-empty `context` when any usable snippet exists
- Adaptive extraction size limits (higher for trusted hosts)
- Expanded metrics / error taxonomy (timeouts, blocked, size limits, Lightpanda, search cache)
- Search result cache (TTL configurable; later refined in 0.5.0)

### Changed
- Video engines demoted/disabled for text-first agent results
- Version surface on `/health` and `/metrics`

## [0.3.x] — prior

### Baseline
- FastAPI API over embedded SearXNG
- Trafilatura extraction, optional Lightpanda path (disabled by default)
- `/v1/search`, `/v1/scrape`, `/v1/crawl`, `/health`, bearer auth, SSRF protections
- Single-container Docker deploy for Render

---

### Commit map (selected)

| Version theme | Example commits |
|---------------|-----------------|
| 0.6 browser | `Add bounded Playwright browser`, `Expose POST /v1/browse`, `Install Playwright Chromium` |
| 0.5 hybrid | `Hybrid multi-provider search (0.5.0)`, `Add Tavily + Exa providers`, Settings 500 fix |
| 0.4 agent search | `Wire modular search API (0.4.0)`, ranking module, adaptive size limits, video engine disable |
