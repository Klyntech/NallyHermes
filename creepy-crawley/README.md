# Nally Creepy Crawley

Private self-hosted **search + extract + bounded browser** API for **NallyHermes**.  
Returns source material only — no LLM-generated answers.

**Current version: 0.7.0**

---

## For agents (start here)

Models should not guess the API. Use:

| Resource | URL |
|----------|-----|
| **JSON tool manual** | `GET /v1/agent-manual` |
| **OpenAPI schema** | `GET /openapi.json` |
| **Interactive docs** | `GET /docs` |

Recommended agent workflow:

1. `POST /v1/search` → read `context[]` first, then `results[]`
2. `POST /v1/scrape` when you already have a URL
3. `POST /v1/browse` only for JS / multi-step UI (needs `PLAYWRIGHT_ENABLED`)
4. Always cite `title` + `url`; never treat the API response as a final answer

Auth: `Authorization: Bearer <API_KEY>` on all `/v1/*` routes.

---


## Features

### Hybrid search (0.5.0+)

Parallel fan-out across backends, then merge + re-rank:

| Provider | Role | Config |
|----------|------|--------|
| **SearXNG** | Free local metasearch | `SEARXNG_URL` |
| **Tavily** | Agent-oriented web search | `TAVILY_API_KEY` |
| **Exa** | Semantic / research index | `EXA_API_KEY` |
| **Google** | Google organic results (Serper or CSE) | `SERPER_API_KEY` or `GOOGLE_CSE_*` |

- `SEARCH_PROVIDERS=searxng,tavily,exa,google` (default)
- Providers without keys are skipped automatically
- Response includes `providers_used` and per-result `provider`

### Agent search controls (0.4.0+)

- Text-first defaults: `prefer_text`, `exclude_video`
- `time_range`: `day` \| `week` \| `month` \| `year`
- `boost_domains` / `demote_domains`
- `relevance_mode`: `balanced` (default) or `strict`
- Non-empty `context` when any usable snippet exists
- `research_mode`: multi-query expansion + merge
- Adaptive page size limits (higher for trusted hosts)
- Search response cache (~3 min; **empty results are not cached**)

### Extraction (0.4.0+)

- Trafilatura primary extraction
- Optional Lightpanda JS render for short pages (`LIGHTPANDA_ENABLED`)
- Richer metrics / error taxonomy (`/metrics`)

### Playwright browser (0.6.0)

Bounded agent browser: **goto, click, type, press, wait, tabs, extract, screenshot**.

- Endpoint: `POST /v1/browse`
- Max 12 actions / 3 tabs per session
- Browser tabs persist for up to 6 hours per returned `session_id`; send that ID on later requests
- Sessions are in-memory and are cleared when the service restarts or the six-hour limit expires
- Public `http(s)` only (SSRF-safe)
- Opt-in: `PLAYWRIGHT_ENABLED=true`

---

## Quick search example

```bash
curl -X POST https://YOUR_HOST/v1/search \
  -H 'Authorization: Bearer YOUR_API_KEY' \
  -H 'Content-Type: application/json' \
  -d '{
    "query": "latest AI research transformers",
    "max_results": 8,
    "topic": "general",
    "time_range": "year",
    "prefer_text": true,
    "exclude_video": true,
    "relevance_mode": "balanced",
    "extract_content": true,
    "max_content_results": 5,
    "boost_domains": ["arxiv.org", "openai.com"]
  }'
```

## Browse example

```bash
curl -X POST https://YOUR_HOST/v1/browse \
  -H 'Authorization: Bearer YOUR_API_KEY' \
  -H 'Content-Type: application/json' \
  -d '{
    "actions": [
      {"type": "goto", "url": "https://example.com"},
      {"type": "click", "selector": "a[href=\"/more\"]"},
      {"type": "wait", "selector": "article"},
      {"type": "extract"}
    ]
  }'
```

The response includes `session_id` and `session_expires_at`. Reuse the same browser context and its open tabs by sending `session_id` with the next request:

```json
{
  "session_id": "<session_id from the previous response>",
  "actions": [{"type": "extract"}]
}
```

Supported action types: `goto`, `click`, `type`, `press`, `wait`, `wait_ms`, `extract`, `screenshot`, `new_tab`, `switch_tab`, `close_tab`.

---

## Endpoints

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/` | no | Service info |
| `GET` | `/health` | no | Liveness + backend status |
| `GET` | `/metrics` | Bearer | Process counters / error taxonomy |
| `POST` | `/v1/search` | Bearer | Hybrid search + optional extract |
| `POST` | `/v1/scrape` | Bearer | Single-page extract |
| `POST` | `/v1/crawl` | Bearer | Bounded same-host crawl |
| `POST` | `/v1/browse` | Bearer | Playwright action session |

OpenAPI UI: `/docs`

---

## Environment

```bash
cp .env.example .env
```

| Variable | Purpose | Default |
|----------|---------|---------|
| `API_KEY` | Bearer token (required) | — |
| `SEARXNG_URL` | Local SearXNG | `http://127.0.0.1:8080` |
| `SEARCH_PROVIDERS` | Comma list | `searxng,tavily,exa` |
| `TAVILY_API_KEY` | Enable Tavily | empty |
| `EXA_API_KEY` | Enable Exa | empty |
| `SERPER_API_KEY` | Google results via Serper | empty |
| `GOOGLE_CSE_API_KEY` / `GOOGLE_CSE_CX` | Google Programmable Search | empty |
| `PLAYWRIGHT_ENABLED` | Agent browser | `false` |
| `LIGHTPANDA_ENABLED` | JS short-page fallback | `false` |
| `SEARCH_CACHE_TTL_SECONDS` | Search cache TTL | `180` |

---

## Deploy

Single container: FastAPI + loopback SearXNG (+ optional Chromium).

```bash
docker compose up --build -d
```

On Render: set env vars above, deploy branch `NallyCreepyCrawley`.  
First build with Playwright is slower and produces a larger image.

---

## Agent integration (NallyHermes)

1. Prefer `context[]` passages for grounding  
2. Use `extracted_content` when `extraction_status == "success"`  
3. Keep title + URL for citations  
4. Check `providers_used` for observability  
5. Use `/v1/browse` only when search/scrape is insufficient (JS apps, multi-step flows)

See [CHANGELOG.md](./CHANGELOG.md) for version history.
