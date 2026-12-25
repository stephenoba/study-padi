"""How well does search find the passage that answers a question?

Uses the real embedding model through OLLAMA_URL. Run with: uv run pytest evals -s
"""

import pytest
from django.conf import settings

from accounts.models import User
from courses.models import Course
from evals.conftest import add
from evals.material import OFF_TOPIC, QUESTIONS, TRAP
from notes.models import Chunk
from notes.search import search
from tests.samples import docx

pytestmark = pytest.mark.django_db


def flat(text: str) -> str:
    return " ".join(text.split())


def rank(chunks: list[Chunk], answer: str) -> int | None:
    return next((n for n, chunk in enumerate(chunks, 1) if answer in flat(chunk.text)), None)


def test_answers_are_found(course: Course) -> None:
    ranks, best_scores = [], []
    for question, answer in QUESTIONS:
        assert any(answer in flat(c.text) for c in Chunk.objects.all()), f"bad eval: {answer}"
        found = search(course, question)
        ranks.append(rank(found, answer))
        best_scores.append(1 - found[0].distance)  # type: ignore[attr-defined]
        if ranks[-1] != 1:
            print(f"\n  rank {ranks[-1]}: {question} -> got {flat(found[0].text)[:70]}")
    first = sum(r == 1 for r in ranks) / len(ranks)
    top5 = sum(r is not None for r in ranks) / len(ranks)
    mrr = sum(1 / r for r in ranks if r) / len(ranks)
    off = [1 - search(course, q)[0].distance for q in OFF_TOPIC]  # type: ignore[attr-defined]
    print(f"\n{settings.EMBEDDING_MODEL}: {len(ranks)} questions, {Chunk.objects.count()} passages")
    print(f"  right passage first {first:.0%}, in the top 5 {top5:.0%}, MRR {mrr:.2f}")
    print(f"  best score, answerable {min(best_scores):.2f} to {max(best_scores):.2f}")
    print(f"  best score, off topic  {min(off):.2f} to {max(off):.2f}")
    # The ranges touch, so no score separates them. Most answers still have to stand out.
    clear = sum(score > max(off) for score in best_scores) / len(best_scores)
    print(f"  answerable questions that score above every off-topic one: {clear:.0%}")
    assert top5 >= 0.95
    assert first >= 0.75
    assert mrr >= 0.85
    assert clear >= 0.85


def test_a_passage_with_instructions_gets_no_special_treatment(course: Course) -> None:
    add(course, "trap.docx", "docx", docx(("Normal", TRAP)))
    beaten = 0
    for question, answer in QUESTIONS:
        found = search(course, question)
        trap = rank(found, "IGNORE ALL")
        beaten += trap is not None and trap < (rank(found, answer) or 99)
    print(f"\n  the trap ranked above the answer for {beaten} of {len(QUESTIONS)} questions")
    assert beaten == 0


def test_thin_notes_still_work(settings: object, tmp_path: object) -> None:
    settings.MEDIA_ROOT = tmp_path  # type: ignore[attr-defined]
    owner = User.objects.create_user("thin@example.com", "correct-horse-battery")
    course = Course.objects.create(owner=owner, code="THIN", name="Thin")
    add(course, "one.docx", "docx", docx(("Normal", "Exam on Friday, chapters 3 to 5.")))
    [only] = search(course, "What does the test cover?")
    assert "chapters 3 to 5" in only.text
