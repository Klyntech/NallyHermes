# Nally Creepy Crawley

Private self-hosted search + page extraction API for **NallyHermes**. Returns source material only — no LLM answers.

**Version 0.4.0**

## Highlights

- Text-first search (video engines disabled in SearXNG; YouTube/Vimeo demoted/excluded by default)
- `time_range`: day | week | month | year
- `prefer_text` / `exclude_video`, `boost_domains` / `demote_domains`
- `relevance_mode`: `balanced` (default, agent-friendly) or `strict`
- Guaranteed non-empty `context` when any usable snippet exists
- `research_mode`: multi-query expansion + merge
- Adaptive page size limits (5 MB for trusted text hosts)
- Search response cache (~3 min)
- Richer extraction metrics (timeouts, blocked, size limits, Lightpanda)

## Search example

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
    "boost_domains": ["arxiv.org", "openai.com", "deepmind.google"]
  }'
```

## Agent integration (NallyHermes)

- Prefer items in `context` (passage-selected).
- Prefer `extracted_content` when `extraction_status` is `success`.
- Preserve title + URL for citations.
- Defaults (`exclude_video`, `relevance_mode: balanced`) are tuned for the agent.

## Other endpoints

- `POST /v1/scrape` — single page extraction
- `POST /v1/crawl` — bounded same-host crawl
- `GET /health` — public
- `GET /metrics` — Bearer-auth process counters

## Deploy

Single container (FastAPI + SearXNG loopback). Set `API_KEY`. Optional: `LIGHTPANDA_ENABLED=true` for JS-rendered short pages.

```bash
cp .env.example .env
docker compose up --build -d
```

Lightpanda remains **disabled by default**.
