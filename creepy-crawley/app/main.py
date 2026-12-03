from __future__ import annotations

import asyncio
import hashlib
import ipaddress
import logging
import re
import secrets
import socket
import time
from collections import OrderedDict
from typing import Literal
from urllib.parse import urlparse

import httpx
from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field, HttpUrl

from .config import get_settings
from .crawler import (
    canonical_url,
    crawl_site,
    metrics_snapshot,
    record_error,
    scrape_url,
    _metrics as crawler_metrics,
)

logger = logging.getLogger(__name__)
bearer_scheme = HTTPBearer(auto_error=False)

app = FastAPI(
    title="Nally Creepy Crawley",
    description=(
        "Private, self-hosted search, scraping, and bounded site crawling API "
        "backed by SearXNG. Primary search/web provider for NallyHermes."
    ),
    version="0.4.0",
)

MAX_PAGE_BYTES = 2_000_000
MAX_EXTRACTED_CHARS = 12_000
MAX_REDIRECTS = 4
PAGE_FETCH_TIMEOUT = 10.0
PAGE_FETCH_CONCURRENCY = 4

VIDEO_HOST_MARKERS = (
    "youtube.com",
    "youtu.be",
    "vimeo.com",
    "dailymotion.com",
    "tiktok.com",
    "twitch.tv",
    "youtube-nocookie.com",
    "player.vimeo.com",
)

_search_cache: OrderedDict[str, tuple[float, dict]] = OrderedDict()
_search_cache_lock = asyncio.Lock()


class ScrapeRequest(BaseModel):
    url: HttpUrl


class CrawlRequest(BaseModel):
    url: HttpUrl
    max_pages: int = Field(default=5, ge=1, le=20)
    max_depth: int = Field(default=1, ge=0, le=2)
    allow_domains: list[str] = Field(default_factory=list, max_length=50)
    deny_domains: list[str] = Field(default_factory=list, max_length=50)
    use_sitemap: bool = True


class SearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    max_results: int = Field(default=10, ge=1, le=100)
    topic: Literal["general", "news"] = "general"
    include_domains: list[str] = Field(default_factory=list)
    exclude_domains: list[str] = Field(default_factory=list)
    extract_content: bool = True
    max_content_results: int = Field(default=5, ge=0, le=10)
    max_context_chars: int = Field(default=18000, ge=1000, le=40000)
    context_per_source_chars: int = Field(default=4000, ge=500, le=8000)
    time_range: Literal["day", "week", "month", "year"] | None = None
    prefer_text: bool = True
    exclude_video: bool = True
    boost_domains: list[str] = Field(default_factory=list, max_length=30)
    demote_domains: list[str] = Field(default_factory=list, max_length=30)
    relevance_mode: Literal["strict", "balanced"] = "balanced"
    research_mode: bool = False
    language: str | None = Field(default=None, max_length=16)


class SearchResult(BaseModel):
    title: str
    url: HttpUrl
    content: str = ""
    extracted_content: str | None = None
    extraction_status: Literal["success", "unavailable", "skipped"] = "skipped"
    extracted_content_truncated: bool = False
    structured: dict = Field(default_factory=dict)
    score: float | None = None
    published_date: str | None = None
    rank: int | None = None
    score_origin: Literal["searxng", "reranked"] = "searxng"
    relevance_status: Literal["relevant", "uncertain", "low_relevance"] = "uncertain"
    quality_flags: list[str] = Field(default_factory=list)
    published_date_source: Literal["source_reported"] = "source_reported"
    published_date_verified: bool = False
    is_video: bool = False


class ContextItem(BaseModel):
    source_index: int
    title: str
    url: HttpUrl
    text: str
    content_type: Literal["extracted", "snippet"]
    relevance_status: Literal["relevant", "uncertain", "low_relevance"] = "uncertain"
    quality_flags: list[str] = Field(default_factory=list)


class SourceItem(BaseModel):
    index: int
    title: str
    url: HttpUrl
    score: float | None = None
    published_date: str | None = None
    extraction_status: Literal["success", "unavailable", "skipped"]
    content_truncated: bool = False
    rank: int
    score_origin: Literal["searxng", "reranked"] = "searxng"
    relevance_status: Literal["relevant", "uncertain", "low_relevance"] = "uncertain"
    quality_flags: list[str] = Field(default_factory=list)
    published_date_source: Literal["source_reported"] = "source_reported"
    published_date_verified: bool = False
    is_video: bool = False


class SearchResponse(BaseModel):
    query: str
    answer: str | None = None
    images: list = Field(default_factory=list)
    context: list[ContextItem] = Field(default_factory=list)
    sources: list[SourceItem] = Field(default_factory=list)
    results: list[SearchResult]
    response_time: float
    research_queries: list[str] = Field(default_factory=list)
    cache_hit: bool = False
