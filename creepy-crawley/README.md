# Nally Creepy Crawley

Private self-hosted search + page extraction API for **NallyHermes**. Returns source material only — no LLM answers.

**Version 0.5.0**

## Hybrid search providers

Creepy Crawley fans out to one or more backends in parallel, then merges and re-ranks:

| Provider | Role | Config |
|----------|------|--------|
| **SearXNG** | Free local metasearch (always available) | `SEARXNG_URL` |
| **Tavily** | Agent-oriented web search | `TAVILY_API_KEY` |
| **Exa** | Semantic / research-oriented index | `EXA_API_KEY` |

Set `SEARCH_PROVIDERS=searxng,tavily,exa` (default). Providers without API keys are skipped automatically. If only SearXNG is configured, behaviour matches 0.4.x.

Response includes `providers_used` so the agent can see which backends contributed.

## Agent search controls

- Text-first defaults (`prefer_text`, `exclude_video`)
- `time_range`: day | week | month | year
- `boost_domains` / `demote_domains`
- `relevance_mode`: `balanced` (default) or `strict`
- Guaranteed non-empty `context` when any usable snippet exists
- `research_mode`: multi-query expansion + merge
- Adaptive page size limits for trusted hosts
- Search response cache (~3 min; empty results are not cached)

## Example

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

## Other endpoints

- `POST /v1/scrape` — single page extraction
- `POST /v1/crawl` — bounded same-host crawl
- `GET /health` — public
- `GET /metrics` — Bearer-auth process counters

## Deploy

```bash
cp .env.example .env
# Set API_KEY, optional TAVILY_API_KEY and EXA_API_KEY
docker compose up --build -d
```

Lightpanda remains **disabled by default**.
