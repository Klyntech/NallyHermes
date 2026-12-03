from __future__ import annotations

import asyncio
import hashlib
import ipaddress
import logging
import secrets
import socket
import time
from collections import OrderedDict
from urllib.parse import urlparse

import httpx
from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from .config import get_settings
from .crawler import (
    canonical_url,
    crawl_site,
    metrics_snapshot,
    scrape_url,
    _metrics as crawler_metrics,
)
from .models import (
    BrowseSessionRequest,
    CrawlRequest,
    ScrapeRequest,
    SearchRequest,
    SearchResponse,
    SearchResult,
)
from .agent_manual import agent_manual
from .browser import browser_enabled, close_browse_sessions, run_browse_session
from .providers import multi_provider_search
from .ranking import (
    VIDEO_HOST_MARKERS,
    build_context,
    domain_matches,
    expand_research_queries,
    is_video_url,
    rerank_results,
)

logger = logging.getLogger(__name__)
bearer_scheme = HTTPBearer(auto_error=False)

app = FastAPI(
    title="Nally Creepy Crawley",
    description=(
        "Primary search/web tool provider for NallyHermes agents.\n\n"
        "What this is: hybrid web search (SearXNG + Tavily + Exa), page extraction, "
        "bounded crawl, and optional Playwright browser automation.\n\n"
        "What this is not: an answer engine. Responses are source material only "
        "(context passages, snippets, extracted text). The agent must compose answers.\n\n"
        "Auth: Authorization: Bearer <API_KEY> on /v1/* and /metrics.\n\n"
        "Start here: GET /v1/agent-manual (JSON tool manual) or GET /docs (OpenAPI UI)."
    ),
    version="0.7.0",
    contact={"name": "NallyHermes / Creepy Crawley", "url": "https://github.com/Klyntech/NallyHermes"},
)



@app.on_event("shutdown")
async def shutdown_browser_sessions() -> None:
    await close_browse_sessions()

PAGE_FETCH_TIMEOUT = 10.0
PAGE_FETCH_CONCURRENCY = 4

_search_cache: OrderedDict[str, tuple[float, dict]] = OrderedDict()
_search_cache_lock = asyncio.Lock()


def require_api_key(credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme)) -> None:
    expected = get_settings().api_key.strip()
    if not expected or expected == "change-me-to-a-long-random-secret":
        logger.error("API key auth unavailable: configured_key_present=%s", bool(expected))
        raise HTTPException(
            status_code=503,
            detail="API key is not configured. Set API_KEY before using the search endpoint.",
        )
    supplied = credentials.credentials.strip() if credentials else ""
    matches = bool(supplied) and secrets.compare_digest(supplied, expected)
    if not matches:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid API key")


async def enrich_result(
    result: SearchResult,
    client: httpx.AsyncClient,
    semaphore: asyncio.Semaphore,
) -> None:
    async with semaphore:
        try:
            page = await scrape_url(str(result.url))
            extracted = page.get("content") or ""
            truncated = bool(page.get("content_truncated"))
            result.structured = page.get("structured") or {}
        except (httpx.HTTPError, ValueError, UnicodeError):
            extracted, truncated = None, False
    if extracted:
        result.extracted_content = extracted
        result.extracted_content_truncated = truncated
        result.extraction_status = "success"
    else:
        result.extraction_status = "unavailable"


def search_cache_key(payload: SearchRequest, limit: int) -> str:
    raw = "|".join(
        [
            payload.query.strip().lower(),
            payload.topic,
            str(limit),
            str(payload.time_range),
            str(payload.prefer_text),
            str(payload.exclude_video),
            str(payload.relevance_mode),
            str(payload.research_mode),
            str(payload.extract_content),
            str(payload.max_content_results),
            ",".join(sorted(d.lower() for d in payload.include_domains)),
            ",".join(sorted(d.lower() for d in payload.exclude_domains)),
            ",".join(sorted(d.lower() for d in payload.boost_domains)),
            ",".join(sorted(d.lower() for d in payload.demote_domains)),
            payload.language or "",
        ]
    )
    return hashlib.sha256(raw.encode()).hexdigest()


async def get_cached_search(key: str) -> dict | None:
    settings = get_settings()
    async with _search_cache_lock:
        entry = _search_cache.get(key)
        if not entry:
            return None
        expires, value = entry
        if expires <= time.monotonic():
            _search_cache.pop(key, None)
            return None
        _search_cache.move_to_end(key)
        crawler_metrics["search_cache_hits"] += 1
        return dict(value)


async def store_cached_search(key: str, value: dict) -> None:
    settings = get_settings()
    async with _search_cache_lock:
        _search_cache[key] = (time.monotonic() + settings.search_cache_ttl_seconds, dict(value))
        _search_cache.move_to_end(key)
        while len(_search_cache) > settings.search_cache_max_items:
            _search_cache.popitem(last=False)
        crawler_metrics["search_cache_stores"] += 1




def normalize_searxng_items(
    items: list[dict],
    include_domains: list[str],
    exclude_domains: list[str],
    limit: int,
) -> list[SearchResult]:
    normalized: list[SearchResult] = []
    seen_urls: set[str] = set()
    for item in items:
        raw_url = item.get("url")
        title = (item.get("title") or "").strip()
        if not raw_url or not title:
            continue
        parsed = urlparse(raw_url)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            continue
        host = parsed.hostname
        if include_domains and not domain_matches(host, include_domains):
            continue
        if exclude_domains and domain_matches(host, exclude_domains):
            continue
        normalized_key = canonical_url(raw_url)
        if normalized_key in seen_urls:
            continue
        seen_urls.add(normalized_key)
        try:
            score_raw = item.get("score")
            try:
                score_val = float(score_raw) if score_raw is not None else None
            except (TypeError, ValueError):
                score_val = None
            normalized.append(
                SearchResult(
                    title=title,
                    url=raw_url,
                    content=(item.get("content") or item.get("snippet") or "").strip(),
                    score=score_val,
                    published_date=item.get("publishedDate") or item.get("published_date"),
                    is_video=is_video_url(raw_url),
                    provider=item.get("provider"),
                )
            )
        except (TypeError, ValueError):
            continue
        if len(normalized) >= limit:
            break
    return normalized


@app.post(
    "/v1/scrape",
    dependencies=[Depends(require_api_key)],
    summary="Extract text from one URL",
    response_description="Extracted page title/content/metadata",
    tags=["extract"],
)
async def scrape(payload: ScrapeRequest) -> dict:
    try:
        page = await scrape_url(str(payload.url))
    except httpx.TimeoutException as exc:
        raise HTTPException(status_code=504, detail="Page fetch timed out") from exc
    except httpx.HTTPStatusError as exc:
        raise HTTPException(status_code=502, detail=f"Page returned HTTP {exc.response.status_code}") from exc
    except (httpx.HTTPError, ValueError, UnicodeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)[:240]) from exc
    return {
        "url": page["url"],
        "title": page["title"],
        "content": page["content"],
        "content_truncated": page["content_truncated"],
        "structured": page.get("structured", {}),
        "extraction_method": page.get("extraction_method"),
    }


@app.post(
    "/v1/crawl",
    dependencies=[Depends(require_api_key)],
    summary="Bounded same-host crawl",
    tags=["extract"],
)
async def crawl(payload: CrawlRequest) -> dict:
    try:
        pages = await crawl_site(
            str(payload.url),
            payload.max_pages,
            payload.max_depth,
            payload.allow_domains,
            payload.deny_domains,
            payload.use_sitemap,
        )
    except (httpx.TimeoutException, httpx.HTTPError) as exc:
        raise HTTPException(status_code=502, detail="Crawl request failed") from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)[:240]) from exc
    return {
        "start_url": str(payload.url),
        "max_pages": payload.max_pages,
        "max_depth": payload.max_depth,
        "sitemap_discovery": payload.use_sitemap,
        "pages_attempted": len(pages),
        "pages_crawled": sum(1 for page in pages if page.get("status") != "error"),
        "pages_failed": sum(1 for page in pages if page.get("status") == "error"),
        "pages": pages,
    }


@app.get("/metrics", dependencies=[Depends(require_api_key)])
async def metrics() -> dict:
    return {"service": "nally-creepy-crawley", "version": "0.7.0", "metrics": metrics_snapshot()}




@app.get(
    "/v1/agent-manual",
    summary="Agent tool manual (machine-readable)",
    tags=["docs"],
    response_description="How to use this service: tools, args, and recommended agent workflow",
)
async def get_agent_manual() -> dict:
    """JSON manual for models and orchestrators. Prefer this over guessing request shapes."""
    return agent_manual("0.7.0")


@app.get("/")
async def root() -> dict:
    return {
        "service": "nally-creepy-crawley",
        "version": "0.7.0",
        "docs": "/docs",
        "openapi": "/openapi.json",
        "agent_manual": "/v1/agent-manual",
        "health": "/health",
        "browser": browser_enabled(),
        "purpose": "Hybrid search + extract + bounded browser for NallyHermes. Source material only.",
    }


@app.post(
    "/v1/browse",
    dependencies=[Depends(require_api_key)],
    summary="Playwright actions: goto/click/type/tabs/extract",
    tags=["browser"],
)
async def browse(payload: BrowseSessionRequest) -> dict:
    """Bounded Playwright session with six-hour tab persistence via session_id."""
    if not browser_enabled():
        raise HTTPException(
            status_code=503,
            detail="Playwright browser disabled. Set PLAYWRIGHT_ENABLED=true on the service.",
        )
    try:
        actions = [action.model_dump(exclude_none=True) for action in payload.actions]
        return await run_browse_session(
            actions,
            session_id=getattr(payload, "session_id", None),
            allow_evaluate=payload.allow_evaluate,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)[:240]) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)[:240]) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"Browser session failed: {str(exc)[:200]}") from exc


@app.get("/health")
async def health() -> dict:
    settings = get_settings()
    try:
        async with httpx.AsyncClient(timeout=settings.request_timeout_seconds) as client:
            response = await client.get(f"{settings.searxng_url.rstrip('/')}/healthz")
            response.raise_for_status()
        search_status = "ok"
    except (httpx.HTTPError, ValueError):
        search_status = "unavailable"
    return {
        "status": "ok" if search_status == "ok" else "degraded",
        "search_backend": search_status,
        "crawler": "available",
        "browser": browser_enabled(),
        "version": "0.7.0",
    }


@app.post(
    "/v1/search",
    response_model=SearchResponse,
    dependencies=[Depends(require_api_key)],
    summary="Hybrid web search for agents",
    response_description="Ranked sources + packed context passages (not an answer)",
    tags=["search"],
)
async def search(payload: SearchRequest) -> SearchResponse:
    settings = get_settings()
    limit = min(payload.max_results, settings.max_results_limit)
    cache_key = search_cache_key(payload, limit)
    started = time.perf_counter()

    cached = await get_cached_search(cache_key)
    if cached is not None:
        cached["response_time"] = round(time.perf_counter() - started, 3)
        cached["cache_hit"] = True
        return SearchResponse(**cached)

    queries = expand_research_queries(payload.query) if payload.research_mode else [payload.query]
    collected_items: list[dict] = []
    providers_used: list[str] = []

    try:
        async with httpx.AsyncClient(timeout=settings.request_timeout_seconds, follow_redirects=True) as client:
            for q in queries:
                items, used = await multi_provider_search(
                    client,
                    settings,
                    q,
                    topic=payload.topic,
                    time_range=payload.time_range,
                    language=payload.language,
                    include_domains=payload.include_domains,
                    exclude_domains=payload.exclude_domains,
                    limit=limit,
                )
                collected_items.extend(items)
                for name in used:
                    if name not in providers_used:
                        providers_used.append(name)
    except httpx.TimeoutException as exc:
        raise HTTPException(status_code=504, detail="Search backend timed out") from exc
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=502, detail="Search backend request failed") from exc

    exclude = list(payload.exclude_domains)
    if payload.exclude_video:
        for marker in VIDEO_HOST_MARKERS:
            if marker not in exclude:
                exclude.append(marker)

    fetch_limit = min(max(limit * 3, limit), 60)
    normalized = normalize_searxng_items(
        collected_items, payload.include_domains, exclude, fetch_limit
    )
    normalized = rerank_results(
        normalized,
        payload.boost_domains,
        payload.demote_domains,
        payload.prefer_text,
        payload.exclude_video,
    )[:limit]

    if payload.extract_content and payload.max_content_results:
        selected = normalized[: payload.max_content_results]
        semaphore = asyncio.Semaphore(PAGE_FETCH_CONCURRENCY)
        timeout = httpx.Timeout(PAGE_FETCH_TIMEOUT, connect=3.0)
        limits = httpx.Limits(max_connections=PAGE_FETCH_CONCURRENCY, max_keepalive_connections=2)
        async with httpx.AsyncClient(
            timeout=timeout,
            limits=limits,
            follow_redirects=False,
            headers={"User-Agent": "NallyCreepyCrawley/0.7.0 (+page text extraction)"},
        ) as client:
            await asyncio.gather(*(enrich_result(result, client, semaphore) for result in selected))

    context, sources = build_context(
        payload.query,
        normalized,
        payload.max_context_chars,
        payload.context_per_source_chars,
        relevance_mode=payload.relevance_mode,
    )

    response = SearchResponse(
        query=payload.query,
        context=context,
        sources=sources,
        results=normalized,
        response_time=round(time.perf_counter() - started, 3),
        research_queries=queries if payload.research_mode else [],
        cache_hit=False,
        providers_used=providers_used,
    )
    # Avoid caching empty responses so transient backend failures recover quickly.
    if normalized:
        await store_cached_search(cache_key, response.model_dump(mode="json"))
    return response
