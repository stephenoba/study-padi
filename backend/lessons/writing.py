"""Write a lesson from a course's notes, one small step at a time. The job queue only calls this."""

from typing import Any

from django.db import transaction
from pydantic import BaseModel, Field, RootModel, ValidationError, field_validator

from ai.answers import UnusableAnswer, WriterRefused, WriterUnavailable
from ai.writing import write
from courses.models import Course
from lessons.models import Lesson, LessonPart
from lessons.prompts import (
    INSTRUCTIONS,
    MAX_PARAGRAPHS,
    MAX_PARTS,
    PLAN,
    RELEVANT,
    material,
    part_schema,
    plan_schema,
    relevant_schema,
)
from notes.embeddings import EmbeddingRejected, EmbeddingUnavailable
from notes.models import Chunk
from notes.search import OutdatedEmbeddings, search

PASSAGES = 8
# Tokens of notes that fit the local models' context, next to the instructions and the answer.
BUDGET = 4500


class SearchUnavailable(WriterUnavailable):
    """The passages can't be picked, whichever model writes."""

    shown = "Your notes can't be searched right now. Try again later."


class _Text(BaseModel):
    @field_validator("*", mode="before")
    @classmethod
    def tidy(cls, value: Any) -> Any:
        # Postgres can't store NUL characters.
        return value.replace("\x00", "").strip() if isinstance(value, str) else value


class Judged(BaseModel):
    use: bool


class Relevant(RootModel[dict[str, Judged]]):
    """Whether each passage is about the topic."""


class PlannedPart(_Text):
    kind: LessonPart.Kind
    heading: str = Field(min_length=1)
    passages: list[int] = Field(min_length=1)


class Plan(_Text):
    parts: list[PlannedPart] = Field(min_length=1, max_length=MAX_PARTS)


class Paragraph(_Text):
    text: str = Field(min_length=1, max_length=6000)
    passages: list[int] = Field(min_length=1)


class Part(_Text):
    paragraphs: list[Paragraph] = Field(min_length=1, max_length=MAX_PARAGRAPHS)


def write_next(lesson_id: int) -> bool:
    """Plan a lesson or write its next part. Returns whether there is more to do.

    Safe to run again: what's written stays. Raises WriterUnavailable if it's worth trying later.
    """
    lessons = Lesson.objects.select_related("course")
    lesson = lessons.filter(pk=lesson_id, status=Lesson.Status.WRITING).first()
    if lesson is None:
        return False  # deleted, or already finished
    parts = list(lesson.parts.all())
    if not parts:
        return _plan(lesson)
    missing = [part for part in parts if part.paragraphs is None]
    if missing:
        _write(lesson, missing[0], [part.heading for part in parts])
    if len(missing) > 1 or not lesson.parts.exists():
        return True  # without any parts left, it's planned again from the notes there are now
    _finish(lesson, Lesson.Status.READY)
    return False


def _plan(lesson: Lesson) -> bool:
    found = find(lesson.course, lesson.topic)
    # Asked on its own, because models that plan at the same time make a lesson of anything.
    texts = [passage.text for passage in found]
    about = material(texts, topic=lesson.topic)
    answers = _ask(lesson, RELEVANT, about, relevant_schema(len(found)), Relevant).root
    names = [f"passage_{n}" for n in range(1, len(found) + 1)]
    if not set(names) <= set(answers):
        raise UnusableAnswer("It didn't say something about every passage")
    passages = [passage for name, passage in zip(names, found, strict=True) if answers[name].use]
    if not passages:
        _finish(lesson, Lesson.Status.NOT_COVERED)
        return False
    about = material([p.text for p in passages], topic=lesson.topic)
    plan = _ask(lesson, PLAN, about, plan_schema(len(passages)), Plan)
    planned = [
        LessonPart(
            lesson=lesson,
            position=n,
            kind=part.kind,
            heading=part.heading[:200],
            planned_from=_ids(part.passages, passages),
        )
        for n, part in enumerate(plan.parts, 1)
    ]
    with transaction.atomic():
        locked = Lesson.objects.select_for_update().filter(pk=lesson.pk).first()
        if locked is None or locked.parts.exists():
            return locked is not None
        LessonPart.objects.bulk_create(planned)
    return True


def _write(lesson: Lesson, part: LessonPart, outline: list[str]) -> None:
    passages = list(
        Chunk.objects.filter(pk__in=part.planned_from, note__course=lesson.course).order_by("id")
    )
    if not passages:  # their file was deleted meanwhile
        part.delete()
        return
    about = material(
        [p.text for p in passages], topic=lesson.topic, outline=outline, heading=part.heading
    )
    schema = part_schema(len(passages))
    answer = _ask(lesson, INSTRUCTIONS[LessonPart.Kind(part.kind)], about, schema, Part)
    paragraphs = [
        {"text": paragraph.text, "passages": _ids(paragraph.passages, passages)}
        for paragraph in answer.paragraphs
    ]
    # Does nothing if the lesson was deleted meanwhile.
    LessonPart.objects.filter(pk=part.pk, paragraphs__isnull=True).update(
        paragraphs=paragraphs, model=lesson.model
    )


def _ids(numbers: list[int], passages: list[Chunk]) -> list[int]:
    """Turn the numbers a model gave into the passages it was shown under them."""
    if not all(1 <= n <= len(passages) for n in numbers):
        raise UnusableAnswer("It's based on a passage that doesn't exist")
    return [passages[n - 1].pk for n in dict.fromkeys(numbers)]


def tokens(text: str) -> float:
    """About how many tokens a text is, rather too many than too few.

    English has about four letters in one. Digits, signs and other scripts can take one each.
    """
    return sum(0.35 if c.isascii() and (c.isalpha() or c.isspace()) else 1 for c in text)


def find(course: Course, topic: str) -> list[Chunk]:
    """The passages closest to a topic, as many as fit. The first step of every lesson."""
    try:
        passages = search(course, topic, PASSAGES)
    except EmbeddingUnavailable as error:
        raise SearchUnavailable("The search model isn't available") from error
    except OutdatedEmbeddings:
        message = "The search model has changed, so your notes need to be embedded again."
        raise WriterRefused(message) from None
    except EmbeddingRejected:
        raise WriterRefused("That topic couldn't be understood. Try a shorter one.") from None
    if not passages:
        # Not the same as notes that don't cover the topic: a search always finds something.
        raise WriterRefused(
            "None of this course's notes are ready to use. Add some, or wait until they've been "
            "read. Then try again."
        )
    # Ollama would cut off what doesn't fit without a word. The best ones come first.
    room: float = BUDGET
    for n, passage in enumerate(passages):
        room -= tokens(passage.text)
        if room < 0:
            return passages[: max(1, n)]
    return passages


def _ask[Answered: BaseModel](
    lesson: Lesson, instructions: str, about: str, schema: dict[str, Any], kind: type[Answered]
) -> Answered:
    answer = write(lesson.course.owner_id, lesson.model, instructions, about, schema)
    try:
        return kind.model_validate_json(answer.text)
    except ValidationError as error:
        # Without the answer itself, which holds text from the student's notes.
        # Nor where it went wrong, because the model can name fields too.
        problems = [e["type"] for e in error.errors(include_input=False)]
        raise UnusableAnswer(f"{lesson.model} wrote something else: {problems[:3]}") from None


def _finish(lesson: Lesson, status: Lesson.Status) -> None:
    Lesson.objects.filter(pk=lesson.pk, status=Lesson.Status.WRITING).update(status=status)


def fail_lesson(lesson_id: int, message: str) -> None:
    Lesson.objects.filter(pk=lesson_id, status=Lesson.Status.WRITING).update(
        status=Lesson.Status.FAILED, error=message
    )
