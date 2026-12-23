import time
from itertools import pairwise

import pytest

from notes.chunking import OVERLAP, SIZE, Section, split


def texts(text: str) -> list[str]:
    return [passage.text for passage in split([Section("Page 1", text)])]


def test_short_text_stays_whole() -> None:
    assert texts("One. Two?\n\nThree!") == ["One. Two?\n\nThree!"]


def test_long_text_is_split_between_sentences_with_overlap() -> None:
    sentences = [f"This is sentence number {n}." for n in range(200)]
    passages = texts(" ".join(sentences))
    assert len(passages) > 3
    for passage in passages:
        assert len(passage) <= SIZE
        assert passage.startswith("This is")
        assert passage.endswith(".")
    for before, after in pairwise(passages):
        first = after.split(". ")[0]
        assert first in before[-OVERLAP - 5 :]
    joined = " ".join(passages)
    assert all(sentence in joined for sentence in sentences)


def test_text_without_sentences_is_cut() -> None:
    passages = texts("x" * (SIZE * 2 + 10))
    assert all(len(passage) <= SIZE for passage in passages)
    assert sum(map(len, passages)) == SIZE * 2 + 10


def test_places_are_never_mixed() -> None:
    passages = split([Section("Page 1", "One."), Section("Page 2", "Two.")])
    assert [(p.location, p.text) for p in passages] == [("Page 1", "One."), ("Page 2", "Two.")]


@pytest.mark.parametrize("unit", [".", "!?", "a\n", " ", ". ", "a"])
def test_hostile_text_takes_linear_time(unit: str) -> None:
    text = unit * (1_000_000 // len(unit))
    start = time.monotonic()
    count = len(texts(text))
    assert time.monotonic() - start < 5  # quadratic would take hours
    assert count <= 1_100


def test_no_passage_is_empty() -> None:
    assert [len(p) for p in texts("x" * SIZE + "\n" + "y" * SIZE)] == [SIZE, SIZE]
