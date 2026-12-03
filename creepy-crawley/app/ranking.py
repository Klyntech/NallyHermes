from __future__ import annotations

import re
from typing import Literal
from urllib.parse import urlparse

from .models import ContextItem, SearchResult, SourceItem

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


def domain_matches(host: str, domains: list[str]) -> bool:
    host = host.lower().rstrip(".")
    return any(
        host == domain.lower().strip().lstrip(".")
        or host.endswith("." + domain.lower().strip().lstrip("."))
        for domain in domains
    )


def is_video_url(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return any(host == marker or host.endswith("." + marker) for marker in VIDEO_HOST_MARKERS)


def assess_relevance(
    query: str,
    title: str,
    text: str,
    mode: Literal["strict", "balanced"] = "balanced",
) -> tuple[str, list[str]]:
    """Passage-first lexical hints. Balanced mode is less aggressive for agent context."""
    stopwords = {
        "the", "and", "for", "with", "from", "that", "this", "how", "what", "when",
        "where", "why", "are", "was", "were", "does", "work", "latest", "using",
        "about", "into", "over", "under", "than", "then", "also", "just", "more",
    }
    tokenize = lambda value: {
        token.lower() for token in re.findall(r"[A-Za-z0-9][A-Za-z0-9'-]{2,}", value)
    }
    terms = tokenize(query) - stopwords
    title_hits = terms & tokenize(title)
    text_hits = terms & tokenize(text)
    if not terms:
        return "uncertain", ["query_has_no_discriminative_terms"]

    flags: list[str] = []
    if len(text.strip()) < 80:
        flags.append("short_content")

    if not text_hits:
        flags.append("title_only_match" if title_hits else "low_query_overlap")
        return "low_relevance", flags

    ratio = len(text_hits) / len(terms)
    sentences = [part for part in re.split(r"(?<=[.!?])\s+|\n+", text) if part.strip()]
    best_sentence_hits = max((len(terms & tokenize(sentence)) for sentence in sentences), default=0)

    if mode == "strict":
        minimum_hits = 1 if len(terms) == 1 else 2
        if len(text_hits) < minimum_hits or best_sentence_hits < minimum_hits:
            flags.append("weak_passage_overlap")
            if title_hits:
                flags.append("title_match_does_not_confirm_passage")
            return "low_relevance", flags
        if ratio < 0.5:
            flags.append("limited_query_overlap")
            return "uncertain", flags
        return "relevant", flags

    if len(text_hits) >= 1 and (best_sentence_hits >= 1 or ratio >= 0.25 or title_hits):
        if ratio >= 0.4 or best_sentence_hits >= 2:
            return "relevant", flags
        flags.append("limited_query_overlap")
        return "uncertain", flags

    flags.append("weak_passage_overlap")
    if title_hits:
        flags.append("title_match_does_not_confirm_passage")
    return "low_relevance", flags


def _select_excerpt(source_text: str, terms: set[str], budget: int) -> str:
    sentences = [part.strip() for part in re.split(r"(?<=[.!?])\s+|\n+", source_text) if part.strip()]
    if terms and sentences:
        ranked = sorted(
            enumerate(sentences),
            key=lambda pair: (
                -len(
                    terms.intersection(
                        {token.lower() for token in re.findall(r"[A-Za-z0-9][A-Za-z0-9'-]{2,}", pair[1])}
                    )
                ),
                pair[0],
            ),
        )
        chosen: list[tuple[int, str]] = []
        used = 0
        for sentence_index, sentence in ranked:
            sentence_terms = {
                token.lower() for token in re.findall(r"[A-Za-z0-9][A-Za-z0-9'-]{2,}", sentence)
            }
            if not terms.intersection(sentence_terms) and chosen:
                continue
            if used + len(sentence) + 1 > budget:
                continue
            chosen.append((sentence_index, sentence))
            used += len(sentence) + 1
        if chosen:
            return " ".join(sentence for _, sentence in sorted(chosen))[:budget].strip()
    return source_text[:budget].strip()


def build_context(
    query: str,
    results: list[SearchResult],
    max_total_chars: int,
    per_source_chars: int,
    relevance_mode: Literal["strict", "balanced"] = "balanced",
) -> tuple[list[ContextItem], list[SourceItem]]:
    """Package source passages for downstream agents without generating an answer."""
    terms = {
        token.lower()
        for token in re.findall(r"[A-Za-z0-9][A-Za-z0-9'-]{2,}", query)
        if len(token) > 2
    }
    context: list[ContextItem] = []
    sources: list[SourceItem] = []
    remaining = max_total_chars
    allowed_for_context = {"relevant"} if relevance_mode == "strict" else {"relevant", "uncertain"}

    for index, result in enumerate(results):
        candidate_text = result.extracted_content or result.content
        relevance, flags = assess_relevance(query, result.title, candidate_text, mode=relevance_mode)
        if len(candidate_text.strip()) < 80 and "short_content" not in flags:
            flags.append("short_content")
        result.rank = index + 1
        result.relevance_status = relevance
        result.quality_flags = flags
        sources.append(
            SourceItem(
                index=index,
                title=result.title,
                url=result.url,
                score=result.score,
                published_date=result.published_date,
                extraction_status=result.extraction_status,
                content_truncated=result.extracted_content_truncated,
                rank=index + 1,
                score_origin=result.score_origin,
                relevance_status=relevance,
                quality_flags=flags,
                is_video=result.is_video,
            )
        )

    for index, result in enumerate(results):
        if remaining <= 0:
            break
        if result.relevance_status not in allowed_for_context:
            continue
        content_type = None
        source_text = result.extracted_content
        if source_text:
            content_type = "extracted"
        elif len(result.content.strip()) >= 40:
            source_text = result.content
            content_type = "snippet"
        if not source_text or not content_type:
            continue
        budget = min(per_source_chars, remaining)
        excerpt = _select_excerpt(source_text, terms, budget)
        if excerpt:
            context.append(
                ContextItem(
                    source_index=index,
                    title=result.title,
                    url=result.url,
                    text=excerpt,
                    content_type=content_type,
                    relevance_status=result.relevance_status,
                    quality_flags=result.quality_flags,
                )
            )
            remaining -= len(excerpt)

    if not context and results:
        for index, result in enumerate(results):
            if remaining <= 0:
                break
            source_text = result.extracted_content or result.content
            if not source_text or len(source_text.strip()) < 40:
                continue
            content_type = "extracted" if result.extracted_content else "snippet"
            budget = min(per_source_chars, remaining)
            excerpt = _select_excerpt(source_text, terms, budget)
            if excerpt:
                context.append(
                    ContextItem(
                        source_index=index,
                        title=result.title,
                        url=result.url,
                        text=excerpt,
                        content_type=content_type,
                        relevance_status=result.relevance_status,
                        quality_flags=list(result.quality_flags) + ["fallback_context"],
                    )
                )
                remaining -= len(excerpt)
                if len(context) >= 3:
                    break

    return context, sources


def expand_research_queries(query: str) -> list[str]:
    """Generate a small set of related queries for research mode (no LLM)."""
    base = query.strip()
    variants = [base]
    lower = base.lower()
    if "overview" not in lower and "what is" not in lower:
        variants.append(f"{base} overview")
    if "2024" not in lower and "2025" not in lower and "2026" not in lower:
        variants.append(f"{base} 2025 OR 2026")
    if "site:" not in lower and "filetype:" not in lower:
        variants.append(f"{base} analysis OR report")
    seen: set[str] = set()
    out: list[str] = []
    for v in variants:
        key = v.lower()
        if key not in seen:
            seen.add(key)
            out.append(v)
    return out[:3]


def rerank_results(
    results: list[SearchResult],
    boost_domains: list[str],
    demote_domains: list[str],
    prefer_text: bool,
    exclude_video: bool,
) -> list[SearchResult]:
    """Re-score results for agent usefulness: demote video, apply domain prefs."""
    scored: list[tuple[float, SearchResult]] = []
    for idx, result in enumerate(results):
        host = (urlparse(str(result.url)).hostname or "").lower()
        base = float(result.score) if result.score is not None else max(0.01, 1.0 / (idx + 1))
        multiplier = 1.0
        flags = list(result.quality_flags)

        result.is_video = is_video_url(str(result.url))
        if result.is_video:
            if exclude_video:
                continue
            if prefer_text:
                multiplier *= 0.25
                flags.append("video_demoted")

        if boost_domains and domain_matches(host, boost_domains):
            multiplier *= 1.6
            flags.append("domain_boosted")
        if demote_domains and domain_matches(host, demote_domains):
            multiplier *= 0.4
            flags.append("domain_demoted")

        if len(result.content.strip()) >= 100:
            multiplier *= 1.15
        elif len(result.content.strip()) < 40:
            multiplier *= 0.85

        result.quality_flags = flags
        result.score = round(base * multiplier, 6)
        result.score_origin = "reranked"
        scored.append((result.score, result))

    scored.sort(key=lambda pair: (-pair[0], pair[1].title.lower()))
    return [item for _, item in scored]
