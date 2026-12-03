from app.models import SearchResult
from app.ranking import assess_relevance, is_video_url, rerank_results


def test_relevant_text_is_marked_relevant():
    status, flags = assess_relevance(
        "how do large language models work",
        "Large language models explained",
        "Large language models learn patterns from large text datasets and use attention.",
        mode="strict",
    )
    assert status == "relevant"


def test_unrelated_title_and_text_are_flagged():
    status, flags = assess_relevance(
        "how do large language models work",
        "Daily exercise routines",
        "A guide to running, walking, and fitness training.",
        mode="strict",
    )
    assert status == "low_relevance"
    assert "low_query_overlap" in flags


def test_title_match_cannot_override_unrelated_passage():
    status, flags = assess_relevance(
        "how do large language models work",
        "Large language models - Wikipedia",
        "Demonstrates how to increase efficient exercise by running up and down balls.",
        mode="strict",
    )
    assert status == "low_relevance"
    assert "title_match_does_not_confirm_passage" in flags or "weak_passage_overlap" in flags


def test_one_relevant_term_in_long_passage_is_not_enough_strict():
    status, flags = assess_relevance(
        "how do large language models work",
        "Large language models overview",
        "Models are discussed briefly. The rest covers unrelated exercise routines and sports.",
        mode="strict",
    )
    assert status == "low_relevance"
    assert "weak_passage_overlap" in flags


def test_short_passage_is_flagged():
    status, flags = assess_relevance(
        "large language models",
        "Large language models",
        "Language models.",
        mode="strict",
    )
    assert status == "low_relevance"
    assert "short_content" in flags


def test_video_url_detection():
    assert is_video_url("https://www.youtube.com/watch?v=abc")
    assert is_video_url("https://youtu.be/abc")
    assert not is_video_url("https://en.wikipedia.org/wiki/AI")


def test_rerank_excludes_video_when_requested():
    results = [
        SearchResult(title="Video", url="https://www.youtube.com/watch?v=1", content="clip", score=0.9),
        SearchResult(title="Article", url="https://example.com/ai", content="A" * 120, score=0.5),
    ]
    ranked = rerank_results(results, [], [], prefer_text=True, exclude_video=True)
    assert len(ranked) == 1
    assert "example.com" in str(ranked[0].url)
