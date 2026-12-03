from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, HttpUrl


class ScrapeRequest(BaseModel):
    """Fetch one public page and return extracted main text (no LLM answer)."""

    url: HttpUrl = Field(
        ...,
        description="Public http(s) URL to fetch. Private IPs, file://, and credentialed URLs are rejected.",
        examples=["https://en.wikipedia.org/wiki/Artificial_intelligence"],
    )
    render: bool = Field(
        default=False,
        description="If true, prefer JS-aware rendering when available (Lightpanda). Default is plain HTTP + Trafilatura.",
    )


class CrawlRequest(BaseModel):
    """Bounded same-site crawl starting from a URL. Hard caps protect the host."""

    url: HttpUrl = Field(..., description="Start URL (public http/https only).")
    max_pages: int = Field(default=5, ge=1, le=20, description="Maximum pages to fetch in this crawl.")
    max_depth: int = Field(default=1, ge=0, le=2, description="Link depth from the start URL (0 = start page only).")
    allow_domains: list[str] = Field(
        default_factory=list,
        max_length=50,
        description="If non-empty, only these domains (and subdomains) may be crawled.",
    )
    deny_domains: list[str] = Field(
        default_factory=list,
        max_length=50,
        description="Domains to skip even if linked.",
    )
    use_sitemap: bool = Field(default=True, description="Try sitemap discovery when available.")


class SearchRequest(BaseModel):
    """Hybrid web search for agents. Returns ranked sources + packed context passages — not a written answer.

    Typical agent flow:
    1) Call /v1/search with query and prefer_text/exclude_video defaults.
    2) Read `context[]` first (passage-selected text).
    3) Use `results[].extracted_content` when extraction_status is success.
    4) Cite with title + url from sources/results.
    """

    query: str = Field(
        ...,
        min_length=1,
        max_length=500,
        description="Search query. Operators like site: and filetype: are passed through when the backend supports them.",
        examples=["transformer architecture large language models"],
    )
    max_results: int = Field(default=10, ge=1, le=100, description="Max ranked results to return after merge/rerank.")
    topic: Literal["general", "news"] = Field(
        default="general",
        description="Search vertical. Use news for recent reporting; general for evergreen/docs.",
    )
    include_domains: list[str] = Field(
        default_factory=list,
        description="Hard filter: only keep results from these domains.",
        examples=[["arxiv.org", "openai.com"]],
    )
    exclude_domains: list[str] = Field(
        default_factory=list,
        description="Hard filter: drop results from these domains.",
    )
    extract_content: bool = Field(
        default=True,
        description="If true, fetch top pages and extract full text into extracted_content.",
    )
    max_content_results: int = Field(
        default=5,
        ge=0,
        le=10,
        description="How many top results to fetch for extraction when extract_content is true.",
    )
    max_context_chars: int = Field(
        default=18000,
        ge=1000,
        le=40000,
        description="Total character budget for the packed context[] array.",
    )
    context_per_source_chars: int = Field(
        default=4000,
        ge=500,
        le=8000,
        description="Max characters taken from a single source into context[].",
    )
    time_range: Literal["day", "week", "month", "year"] | None = Field(
        default=None,
        description="Optional freshness window passed to backends that support it.",
    )
    prefer_text: bool = Field(
        default=True,
        description="Demote video hosts in ranking so agents get readable pages first.",
    )
    exclude_video: bool = Field(
        default=True,
        description="Drop known video hosts (YouTube, Vimeo, etc.) from results.",
    )
    boost_domains: list[str] = Field(
        default_factory=list,
        max_length=30,
        description="Soft boost: raise ranking score for these domains.",
        examples=[["arxiv.org", "nature.com"]],
    )
    demote_domains: list[str] = Field(
        default_factory=list,
        max_length=30,
        description="Soft demote: lower ranking score for these domains.",
    )
    relevance_mode: Literal["strict", "balanced"] = Field(
        default="balanced",
        description="strict = only high-overlap passages in context; balanced = agent-friendly, still filters junk.",
    )
    research_mode: bool = Field(
        default=False,
        description="Run a few related query variants and merge results (no LLM).",
    )
    language: str | None = Field(
        default=None,
        max_length=16,
        description="Optional language hint for backends (e.g. en).",
    )


class SearchResult(BaseModel):
    title: str = Field(description="Result title from the search backend or page.")
    url: HttpUrl = Field(description="Canonical result URL.")
    content: str = Field(default="", description="Snippet from the search backend (may be short).")
    extracted_content: str | None = Field(
        default=None,
        description="Full-page extracted text when extract_content ran successfully.",
    )
    extraction_status: Literal["success", "unavailable", "skipped"] = Field(
        default="skipped",
        description="success = extracted_content present; unavailable = fetch/parse failed; skipped = not attempted.",
    )
    extracted_content_truncated: bool = False
    structured: dict = Field(default_factory=dict, description="Optional structured page metadata (headings, tables, etc.).")
    score: float | None = Field(default=None, description="Ranking score after merge/rerank (higher is better).")
    published_date: str | None = None
    rank: int | None = Field(default=None, description="1-based rank in the returned list.")
    score_origin: Literal["searxng", "reranked"] = "searxng"
    relevance_status: Literal["relevant", "uncertain", "low_relevance"] = "uncertain"
    quality_flags: list[str] = Field(default_factory=list, description="Machine-readable quality notes (e.g. video_demoted).")
    published_date_source: Literal["source_reported"] = "source_reported"
    published_date_verified: bool = False
    is_video: bool = Field(default=False, description="True if URL host is a known video platform.")
    provider: str | None = Field(default=None, description="Upstream that produced this hit: searxng | tavily | exa.")


class ContextItem(BaseModel):
    """Passage selected for agent grounding. Prefer context[] over raw snippets."""

    source_index: int = Field(description="Index into results[] / sources[] for citation.")
    title: str
    url: HttpUrl
    text: str = Field(description="Passage text within the context budget.")
    content_type: Literal["extracted", "snippet"]
    relevance_status: Literal["relevant", "uncertain", "low_relevance"]
    quality_flags: list[str] = Field(default_factory=list)


class SourceItem(BaseModel):
    index: int
    title: str
    url: HttpUrl
    score: float | None = None
    published_date: str | None = None
    extraction_status: Literal["success", "unavailable", "skipped"] = "skipped"
    content_truncated: bool = False
    rank: int | None = None
    score_origin: Literal["searxng", "reranked"] = "searxng"
    relevance_status: Literal["relevant", "uncertain", "low_relevance"] = "uncertain"
    quality_flags: list[str] = Field(default_factory=list)
    is_video: bool = False


class SearchResponse(BaseModel):
    """Agent-facing search payload. Do not treat any field as a final answer — only source material."""

    query: str
    answer: str | None = Field(default=None, description="Always null/empty — this API does not generate answers.")
    context: list[ContextItem] = Field(
        default_factory=list,
        description="Primary grounding text. Use this first.",
    )
    sources: list[SourceItem] = Field(default_factory=list, description="Citation metadata aligned with results.")
    results: list[SearchResult] = Field(default_factory=list, description="Full ranked hits including snippets/extractions.")
    images: list[Any] = Field(default_factory=list, description="Unused; reserved for compatibility.")
    response_time: float | None = None
    research_queries: list[str] = Field(
        default_factory=list,
        description="Query variants used when research_mode was true.",
    )
    cache_hit: bool = False
    providers_used: list[str] = Field(
        default_factory=list,
        description="Which backends contributed: searxng, tavily, exa.",
    )


class BrowseAction(BaseModel):
    """One step in a bounded Playwright session. Max 12 actions per request."""

    type: str = Field(
        ...,
        description=(
            "Action type: goto | click | type | press | wait | wait_ms | extract | screenshot | "
            "new_tab | switch_tab | close_tab. evaluate is disabled unless allow_evaluate is true."
        ),
        examples=["goto"],
    )
    url: str | None = Field(default=None, description="Required for goto. Public http(s) only.")
    selector: str | None = Field(default=None, description="CSS selector for click/type/wait/press.")
    text: str | None = Field(default=None, description="Text to type (type action).")
    key: str | None = Field(default=None, description="Key name for press (e.g. Enter).")
    ms: int | None = Field(default=None, description="Milliseconds for wait_ms (capped).")
    timeout_ms: int | None = Field(default=None, description="Optional timeout override for goto/click/wait.")
    state: str | None = Field(default=None, description="wait state: visible | attached | hidden | etc.")
    tab: int | None = Field(default=None, description="Tab index for switch_tab/close_tab.")
    clear: bool | None = Field(default=None, description="For type: clear field before typing (default true).")
    full_page: bool | None = Field(default=None, description="For screenshot: full page vs viewport.")
    expression: str | None = Field(default=None, description="Only for evaluate when explicitly allowed.")


class BrowseSessionRequest(BaseModel):
    """Run a bounded browser automation session (Playwright). Requires PLAYWRIGHT_ENABLED=true.

    Use when search/scrape is not enough (JS apps, multi-step navigation, login flows with session_id).
    """

    session_id: str | None = Field(
        default=None,
        min_length=1,
        max_length=128,
        description="Optional. Reuse a previous browse session_id to keep tabs/cookies for up to ~6 hours.",
    )
    actions: list[BrowseAction] = Field(
        ...,
        min_length=1,
        max_length=12,
        description="Ordered actions to run in one session (or continued session when session_id is supported).",
        examples=[
            [
                {"type": "goto", "url": "https://example.com"},
                {"type": "extract"},
            ]
        ],
    )
    allow_evaluate: bool = Field(
        default=False,
        description="Allow page.evaluate JS. Keep false unless the operator fully trusts the workflow.",
    )
