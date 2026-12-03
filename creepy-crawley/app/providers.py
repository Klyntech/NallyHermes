"""External search providers: SearXNG (local), Tavily, Exa.

All providers return a list of normalized dicts:
  {title, url, content, score, published_date, provider}
"""
from __future__ import annotations

import logging
from typing import Any

import httpx

from .config import Settings

logger = logging.getLogger(__name__)

TIME_RANGE_TO_DAYS = {"day": 1, "week": 7, "month": 30, "year": 365}


def _days_for_time_range(time_range: str | None) -> int | None:
    if not time_range:
        return None
    return TIME_RANGE_TO_DAYS.get(time_range)


async def search_searxng(
    client: httpx.AsyncClient,
    settings: Settings,
    query: str,
    *,
    topic: str = "general",
    time_range: str | None = None,
    language: str | None = None,
    limit: int = 10,
) -> list[dict[str, Any]]:
    params: dict[str, str | int] = {
        "q": query,
        "format": "json",
        "categories": "news" if topic == "news" else "general",
        "language": language or "all",
    }
    if time_range:
        params["time_range"] = time_range
    try:
        response = await client.get(
            f"{settings.searxng_url.rstrip('/')}/search",
            params=params,
            timeout=settings.request_timeout_seconds,
        )
        response.raise_for_status()
        data = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("searxng search failed: %s", exc)
        return []

    out: list[dict[str, Any]] = []
    for item in list(data.get("results") or [])[: max(limit * 3, limit)]:
        url = item.get("url")
        title = (item.get("title") or "").strip()
        if not url or not title:
            continue
        score = item.get("score")
        try:
            score_f = float(score) if score is not None else None
        except (TypeError, ValueError):
            score_f = None
        out.append(
            {
                "title": title,
                "url": url,
                "content": (item.get("content") or item.get("snippet") or "").strip(),
                "score": score_f,
                "published_date": item.get("publishedDate") or item.get("published_date"),
                "provider": "searxng",
            }
        )
    return out


async def search_tavily(
    client: httpx.AsyncClient,
    settings: Settings,
    query: str,
    *,
    topic: str = "general",
    time_range: str | None = None,
    include_domains: list[str] | None = None,
    exclude_domains: list[str] | None = None,
    limit: int = 10,
) -> list[dict[str, Any]]:
    api_key = (settings.tavily_api_key or "").strip()
    if not api_key:
        return []

    body: dict[str, Any] = {
        "query": query,
        "search_depth": "basic",
        "include_answer": False,
        "include_raw_content": False,
        "max_results": min(max(limit, 1), 20),
        "topic": "news" if topic == "news" else "general",
    }
    days = _days_for_time_range(time_range)
    if days is not None:
        body["days"] = days
    if include_domains:
        body["include_domains"] = include_domains[:20]
    if exclude_domains:
        body["exclude_domains"] = exclude_domains[:20]

    try:
        response = await client.post(
            "https://api.tavily.com/search",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json=body,
            timeout=settings.request_timeout_seconds,
        )
        response.raise_for_status()
        data = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("tavily search failed: %s", exc)
        return []

    out: list[dict[str, Any]] = []
    for item in list(data.get("results") or []):
        url = item.get("url")
        title = (item.get("title") or "").strip()
        if not url or not title:
            continue
        score = item.get("score")
        try:
            score_f = float(score) if score is not None else None
        except (TypeError, ValueError):
            score_f = None
        out.append(
            {
                "title": title,
                "url": url,
                "content": (item.get("content") or item.get("snippet") or "").strip(),
                "score": score_f,
                "published_date": item.get("published_date"),
                "provider": "tavily",
            }
        )
    return out


async def search_exa(
    client: httpx.AsyncClient,
    settings: Settings,
    query: str,
    *,
    topic: str = "general",
    time_range: str | None = None,
    include_domains: list[str] | None = None,
    exclude_domains: list[str] | None = None,
    limit: int = 10,
) -> list[dict[str, Any]]:
    api_key = (settings.exa_api_key or "").strip()
    if not api_key:
        return []

    body: dict[str, Any] = {
        "query": query,
        "type": "auto",
        "numResults": min(max(limit, 1), 20),
        "contents": {"highlights": True, "text": False},
    }
    # Exa uses startPublishedDate for freshness; map coarse ranges.
    if time_range == "day":
        body["startPublishedDate"] = _iso_days_ago(1)
    elif time_range == "week":
        body["startPublishedDate"] = _iso_days_ago(7)
    elif time_range == "month":
        body["startPublishedDate"] = _iso_days_ago(30)
    elif time_range == "year":
        body["startPublishedDate"] = _iso_days_ago(365)
    if include_domains:
        body["includeDomains"] = include_domains[:20]
    if exclude_domains:
        body["excludeDomains"] = exclude_domains[:20]
    if topic == "news":
        # Natural-language bias; Exa news is integrated into main search.
        body["query"] = f"{query} news"

    try:
        response = await client.post(
            "https://api.exa.ai/search",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json=body,
            timeout=settings.request_timeout_seconds,
        )
        response.raise_for_status()
        data = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("exa search failed: %s", exc)
        return []

    out: list[dict[str, Any]] = []
    for item in list(data.get("results") or []):
        url = item.get("url")
        title = (item.get("title") or "").strip()
        if not url or not title:
            continue
        # Prefer highlights, then text, then summary.
        content = ""
        highlights = item.get("highlights")
        if isinstance(highlights, list) and highlights:
            content = " ".join(str(h) for h in highlights if h)
        elif item.get("text"):
            content = str(item.get("text") or "")
        elif item.get("summary"):
            content = str(item.get("summary") or "")
        score = item.get("score")
        try:
            score_f = float(score) if score is not None else None
        except (TypeError, ValueError):
            score_f = None
        out.append(
            {
                "title": title,
                "url": url,
                "content": content.strip(),
                "score": score_f,
                "published_date": item.get("publishedDate") or item.get("published_date"),
                "provider": "exa",
            }
        )
    return out


def _iso_days_ago(days: int) -> str:
    from datetime import datetime, timedelta, timezone

    dt = datetime.now(timezone.utc) - timedelta(days=days)
    return dt.strftime("%Y-%m-%dT00:00:00.000Z")




async def search_google(
    client: httpx.AsyncClient,
    settings: Settings,
    query: str,
    *,
    topic: str = "general",
    time_range: str | None = None,
    include_domains: list[str] | None = None,
    exclude_domains: list[str] | None = None,
    limit: int = 10,
) -> list[dict[str, Any]]:
    """Google organic results via Serper, with Google CSE as fallback."""
    serper_key = (settings.serper_api_key or "").strip()
    if serper_key:
        body: dict[str, Any] = {
            "q": query,
            "num": min(max(limit, 1), 20),
        }
        if topic == "news":
            endpoint = "https://google.serper.dev/news"
        else:
            endpoint = "https://google.serper.dev/search"
        if time_range:
            # Serper tbs-style relative windows
            tbs_map = {"day": "qdr:d", "week": "qdr:w", "month": "qdr:m", "year": "qdr:y"}
            if time_range in tbs_map:
                body["tbs"] = tbs_map[time_range]
        try:
            response = await client.post(
                endpoint,
                headers={
                    "X-API-KEY": serper_key,
                    "Content-Type": "application/json",
                },
                json=body,
                timeout=settings.request_timeout_seconds,
            )
            response.raise_for_status()
            data = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning("serper/google search failed: %s", exc)
            data = {}
        out: list[dict[str, Any]] = []
        items = data.get("news") if topic == "news" else data.get("organic")
        for item in list(items or []):
            url = item.get("link") or item.get("url")
            title = (item.get("title") or "").strip()
            if not url or not title:
                continue
            out.append(
                {
                    "title": title,
                    "url": url,
                    "content": (item.get("snippet") or item.get("content") or "").strip(),
                    "score": None,
                    "published_date": item.get("date") or item.get("published_date"),
                    "provider": "google",
                }
            )
        if out:
            return out

    # Google Programmable Search (Custom Search JSON API)
    cse_key = (settings.google_cse_api_key or "").strip()
    cse_cx = (settings.google_cse_cx or "").strip()
    if not cse_key or not cse_cx:
        return []
    params: dict[str, str | int] = {
        "key": cse_key,
        "cx": cse_cx,
        "q": query,
        "num": min(max(limit, 1), 10),
    }
    if topic == "news":
        params["q"] = f"{query} when:7d" if not time_range else query
    if time_range == "day":
        params["dateRestrict"] = "d1"
    elif time_range == "week":
        params["dateRestrict"] = "w1"
    elif time_range == "month":
        params["dateRestrict"] = "m1"
    elif time_range == "year":
        params["dateRestrict"] = "y1"
    try:
        response = await client.get(
            "https://www.googleapis.com/customsearch/v1",
            params=params,
            timeout=settings.request_timeout_seconds,
        )
        response.raise_for_status()
        data = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("google cse search failed: %s", exc)
        return []
    out = []
    for item in list(data.get("items") or []):
        url = item.get("link")
        title = (item.get("title") or "").strip()
        if not url or not title:
            continue
        out.append(
            {
                "title": title,
                "url": url,
                "content": (item.get("snippet") or "").strip(),
                "score": None,
                "published_date": None,
                "provider": "google",
            }
        )
    return out

async def multi_provider_search(
    client: httpx.AsyncClient,
    settings: Settings,
    query: str,
    *,
    topic: str = "general",
    time_range: str | None = None,
    language: str | None = None,
    include_domains: list[str] | None = None,
    exclude_domains: list[str] | None = None,
    limit: int = 10,
) -> tuple[list[dict[str, Any]], list[str]]:
    """Run configured providers (parallel) and return merged raw items + provider names used."""
    import asyncio

    providers = settings.provider_list()
    if not providers:
        providers = ["searxng"]

    tasks: list[tuple[str, Any]] = []
    for name in providers:
        if name == "searxng":
            tasks.append(
                (
                    name,
                    search_searxng(
                        client,
                        settings,
                        query,
                        topic=topic,
                        time_range=time_range,
                        language=language,
                        limit=limit,
                    ),
                )
            )
        elif name == "tavily" and (settings.tavily_api_key or "").strip():
            tasks.append(
                (
                    name,
                    search_tavily(
                        client,
                        settings,
                        query,
                        topic=topic,
                        time_range=time_range,
                        include_domains=include_domains,
                        exclude_domains=exclude_domains,
                        limit=limit,
                    ),
                )
            )
        elif name == "exa" and (settings.exa_api_key or "").strip():
            tasks.append(
                (
                    name,
                    search_exa(
                        client,
                        settings,
                        query,
                        topic=topic,
                        time_range=time_range,
                        include_domains=include_domains,
                        exclude_domains=exclude_domains,
                        limit=limit,
                    ),
                )
            )
        elif name in {"google", "serper"} and (
            (settings.serper_api_key or "").strip()
            or (
                (settings.google_cse_api_key or "").strip()
                and (settings.google_cse_cx or "").strip()
            )
        ):
            tasks.append(
                (
                    "google",
                    search_google(
                        client,
                        settings,
                        query,
                        topic=topic,
                        time_range=time_range,
                        include_domains=include_domains,
                        exclude_domains=exclude_domains,
                        limit=limit,
                    ),
                )
            )

    if not tasks:
        # Always at least try SearXNG
        tasks.append(
            (
                "searxng",
                search_searxng(
                    client,
                    settings,
                    query,
                    topic=topic,
                    time_range=time_range,
                    language=language,
                    limit=limit,
                ),
            )
        )

    names = [n for n, _ in tasks]
    results = await asyncio.gather(*(t for _, t in tasks), return_exceptions=True)

    merged: list[dict[str, Any]] = []
    used: list[str] = []
    for name, result in zip(names, results):
        if isinstance(result, Exception):
            logger.warning("provider %s raised: %s", name, result)
            continue
        if result:
            used.append(name)
            merged.extend(result)
    return merged, used
