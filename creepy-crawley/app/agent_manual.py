"""Machine-readable and human-readable manuals for agent clients."""

from __future__ import annotations

from .browser import browser_enabled


def agent_manual(version: str) -> dict:
    """Compact tool manual intended for LLM tool-routing and operator docs."""
    return {
        "service": "nally-creepy-crawley",
        "version": version,
        "purpose": (
            "Private search, page extraction, bounded crawl, and optional Playwright browser "
            "for NallyHermes agents. Returns source material only — never a final written answer."
        ),
        "auth": {
            "type": "http_bearer",
            "header": "Authorization: Bearer <API_KEY>",
            "notes": "All /v1/* routes and /metrics require the API key. / and /health are public.",
        },
        "how_agents_should_use_this": [
            "Prefer POST /v1/search for discovery. Read response.context[] first for grounding passages.",
            "Use results[].extracted_content when extraction_status is success; cite title + url.",
            "Use POST /v1/scrape when you already have a URL and only need page text.",
            "Use POST /v1/crawl for small same-host exploration (strict page/depth caps).",
            "Use POST /v1/browse only when JS interaction or multi-step navigation is required.",
            "Do not invent answers from this API; compose answers in the agent using returned sources.",
            "Check providers_used and quality_flags for observability when results look thin.",
        ],
        "tools": [
            {
                "name": "search",
                "method": "POST",
                "path": "/v1/search",
                "auth": True,
                "when_to_use": "Find sources on the public web for a question or research topic.",
                "body": {
                    "query": "string, required",
                    "max_results": "int 1-100, default 10",
                    "topic": "general | news, default general",
                    "time_range": "day | week | month | year | null",
                    "prefer_text": "bool, default true",
                    "exclude_video": "bool, default true",
                    "relevance_mode": "balanced | strict, default balanced",
                    "extract_content": "bool, default true",
                    "max_content_results": "int 0-10, default 5",
                    "include_domains": "string[] hard allowlist",
                    "exclude_domains": "string[] hard blocklist",
                    "boost_domains": "string[] soft rank boost",
                    "demote_domains": "string[] soft rank demote",
                    "research_mode": "bool, default false — expands query variants",
                    "language": "optional language hint",
                    "max_context_chars": "default 18000",
                    "context_per_source_chars": "default 4000",
                },
                "returns": {
                    "context": "Primary passages for grounding",
                    "sources": "Citation metadata",
                    "results": "Ranked hits with snippets/extractions",
                    "providers_used": "searxng | tavily | exa",
                    "research_queries": "Variants when research_mode",
                },
                "example": {
                    "query": "latest AI research transformers",
                    "topic": "general",
                    "prefer_text": True,
                    "exclude_video": True,
                    "relevance_mode": "balanced",
                    "extract_content": True,
                    "max_content_results": 5,
                    "boost_domains": ["arxiv.org"],
                },
            },
            {
                "name": "scrape",
                "method": "POST",
                "path": "/v1/scrape",
                "auth": True,
                "when_to_use": "You already have a URL and need extracted main text.",
                "body": {"url": "https://...", "render": "bool, default false"},
                "returns": {"url", "title", "content", "content_truncated", "structured", "extraction_method"},
            },
            {
                "name": "crawl",
                "method": "POST",
                "path": "/v1/crawl",
                "auth": True,
                "when_to_use": "Bounded exploration of one site (max_pages <= 20, max_depth <= 2).",
                "body": {
                    "url": "start url",
                    "max_pages": "1-20, default 5",
                    "max_depth": "0-2, default 1",
                    "allow_domains": "optional",
                    "deny_domains": "optional",
                    "use_sitemap": "bool, default true",
                },
            },
            {
                "name": "browse",
                "method": "POST",
                "path": "/v1/browse",
                "auth": True,
                "when_to_use": "JS sites, click/type flows, or multi-step navigation. Requires Playwright enabled.",
                "enabled": browser_enabled(),
                "body": {
                    "actions": "list of {type, url?, selector?, text?, ...}, max 12",
                    "session_id": "optional reuse for ~6h tab persistence",
                    "allow_evaluate": "bool, default false",
                },
                "action_types": [
                    "goto",
                    "click",
                    "type",
                    "press",
                    "wait",
                    "wait_ms",
                    "extract",
                    "screenshot",
                    "new_tab",
                    "switch_tab",
                    "close_tab",
                ],
                "example": {
                    "actions": [
                        {"type": "goto", "url": "https://example.com"},
                        {"type": "extract"},
                    ]
                },
            },
        ],
        "public_routes": [
            {"method": "GET", "path": "/", "purpose": "Service identity"},
            {"method": "GET", "path": "/health", "purpose": "Liveness + backend flags"},
            {"method": "GET", "path": "/docs", "purpose": "Interactive OpenAPI UI"},
            {"method": "GET", "path": "/openapi.json", "purpose": "Full OpenAPI schema"},
            {"method": "GET", "path": "/v1/agent-manual", "purpose": "This manual (JSON)"},
        ],
        "safety": [
            "Only public http(s) URLs; SSRF protections block private networks and file://",
            "Browse actions and crawl sizes are hard-capped",
            "No answer generation — agents must reason over returned sources",
        ],
    }
