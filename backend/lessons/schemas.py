from datetime import datetime
from typing import Annotated

from ninja import Schema
from pydantic import AfterValidator, Field


def _one_line(value: str) -> str:
    if line := " ".join(value.replace("\x00", " ").split()):
        return line
    raise ValueError("Say what you want to learn.")


class LessonIn(Schema):
    topic: Annotated[str, Field(max_length=200), AfterValidator(_one_line)]


class LessonSummaryOut(Schema):
    id: int
    topic: str
    status: str
    created_at: datetime


class SourceOut(Schema):
    number: int
    note_name: str
    location: str
    text: str


class ParagraphOut(Schema):
    text: str
    sources: list[int]  # numbers in the part's own list


class PartOut(Schema):
    kind: str
    heading: str
    model: str
    written: bool
    paragraphs: list[ParagraphOut]  # none until it's written
    sources: list[SourceOut]
    deleted_sources: bool  # some of its notes are gone


class LessonOut(LessonSummaryOut):
    model: str
    error: str
    parts: list[PartOut]
