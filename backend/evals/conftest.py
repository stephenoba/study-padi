import io
from collections.abc import Iterator

import pytest

from accounts.models import User
from courses.models import Course
from evals.material import CELL_BIOLOGY, DATA_STRUCTURES, HISTORY
from notes.models import Chunk, Note
from notes.processing import process_note
from tests.samples import docx, pdf, pptx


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
