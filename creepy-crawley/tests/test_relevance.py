from app.ranking import assess_relevance


def test_title_overlap_alone_does_not_promote_unrelated_passage_strict():
    status, flags = assess_relevance(
        "python asynchronous programming",
        "Python asynchronous programming guide",
        "A recipe for vegetable soup with carrots, onions, and herbs.",
        mode="strict",
    )
    assert status == "low_relevance"
    assert "title_only_match" in flags or "low_query_overlap" in flags


def test_relevant_passage_requires_passage_level_overlap():
    status, _ = assess_relevance(
        "python asynchronous programming",
        "Python documentation",
        "Python asynchronous programming uses async functions and await expressions.",
        mode="strict",
    )
    assert status == "relevant"


def test_balanced_mode_accepts_moderate_overlap():
    status, flags = assess_relevance(
        "large language models training",
        "Training neural networks",
        "Large language models are trained on diverse text corpora using gradient descent.",
        mode="balanced",
    )
    assert status in {"relevant", "uncertain"}
    assert "low_query_overlap" not in flags
