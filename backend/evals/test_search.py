"""How well does search find the passage that answers a question?

Uses the real embedding model through OLLAMA_URL. Run with: uv run pytest evals -s
"""

import io
from collections.abc import Iterator

import pytest
from django.conf import settings

from accounts.models import User
from courses.models import Course
from evals.material import CELL_BIOLOGY, DATA_STRUCTURES, HISTORY, OFF_TOPIC, QUESTIONS, TRAP
from notes.models import Chunk, Note
from notes.processing import process_note
from notes.search import search
from tests.samples import docx, pdf, pptx

pytestmark = pytest.mark.django_db


def add(course: Course, name: str, kind: str, data: bytes) -> None:
    note = Note(course=course, name=name, kind=kind, size=len(data), sha256=name)
    note.file.save(name, io.BytesIO(data))
    while process_note(note.pk):
        pass
    note.refresh_from_db()
    assert note.status == Note.Status.READY, note.error


def as_docx(sections: list[tuple[str, str]]) -> bytes:
    blocks = [b for title, text in sections for b in (("Heading 1", title), ("Normal", text))]
    return docx(*blocks)


@pytest.fixture
def course(settings: object, tmp_path: object) -> Iterator[Course]:
    settings.MEDIA_ROOT = tmp_path  # type: ignore[attr-defined]
    owner = User.objects.create_user("eval@example.com", "correct-horse-battery")
    course = Course.objects.create(owner=owner, code="EVAL", name="Evaluation")
    add(course, "structures 1.docx", "docx", as_docx(DATA_STRUCTURES[:4]))
    pages = (f"{title}. {text}" for title, text in DATA_STRUCTURES[4:])
    add(course, "structures 2.pdf", "pdf", pdf(*pages))
    add(course, "cells.pptx", "pptx", pptx(*(f"{title}\n{text}" for title, text in CELL_BIOLOGY)))
    # One long run of text without headings, so chunking has to find the places to split.
    add(course, "history.docx", "docx", docx(*(("Normal", text) for _, text in HISTORY)))
    assert Chunk.objects.filter(note__name="history.docx").count() > 1
    yield course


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
    assert top5 >= 0.95
    assert first >= 0.75
    assert mrr >= 0.85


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
