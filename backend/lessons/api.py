from collections.abc import Callable
from typing import Any

from django.db import transaction
from django.db.models import QuerySet
from django.http import HttpRequest
from django.shortcuts import get_object_or_404
from ninja import Path, Router, Status
from ninja.errors import HttpError

from accounts.schemas import MessageOut
from accounts.security import UserRateLimit, current_user
from ai import ollama
from ai.answers import WriterRefused, WriterUnavailable
from ai.models import AISettings
from courses.models import Course
from lessons import tasks
from lessons.cost import Cost, cost_of_new, cost_of_rest
from lessons.models import Lesson, LessonPart
from lessons.schemas import (
    AgreementIn,
    EstimateOut,
    LessonIn,
    LessonOut,
    LessonSummaryOut,
    TopicIn,
)
from notes.models import Chunk, Note

MAX_LESSONS = 200

router = Router(tags=["lessons"])


def _course(request: HttpRequest, course_id: int) -> Course:
    """Someone else's course looks the same as one that doesn't exist."""
    return get_object_or_404(Course, pk=course_id, owner=current_user(request))


def _model(request: HttpRequest) -> str:
    """The model the student chose, if it can be used."""
    user = current_user(request)
    model = (AISettings.objects.filter(owner=user).first() or AISettings(owner=user)).model
    if model in AISettings.OllamaModel.values:
        try:
            if model not in ollama.installed():
                raise HttpError(409, "Download the model first, or choose another in Settings.")
        except WriterUnavailable:
            message = "Ollama, which runs the local models, can't be reached. Try again soon."
            raise HttpError(503, message) from None
    return model


def _check_notes(course: Course) -> None:
    if not course.notes.filter(status=Note.Status.READY).exists():
        raise HttpError(400, "Lessons come from your notes. Add some, and wait until they're read.")


def _check_room(course: Course) -> None:
    if course.lessons.count() >= MAX_LESSONS:
        message = f"A course can have up to {MAX_LESSONS} lessons. Delete one first."
        raise HttpError(400, message)


def _check_agreed(model: str, agreed_model: str) -> None:
    """OpenAI bills the student, so nothing starts before they agreed to what this model costs."""
    if model in AISettings.OpenAIModel.values and model != agreed_model:
        raise HttpError(409, "This model costs money. Look at the cost first, then try again.")


def _estimate(model: str, cost: Callable[[], Cost | None]) -> dict[str, Any]:
    try:
        return {"model": model, "cost": cost()}
    except WriterUnavailable as error:
        raise HttpError(503, error.shown) from None
    except WriterRefused as error:
        raise HttpError(400, str(error)) from None


@router.get("", response=list[LessonSummaryOut])
def list_lessons(request: HttpRequest, course_id: Path[int]) -> QuerySet[Lesson]:
    return _course(request, course_id).lessons.order_by("-created_at", "-id")


@router.post(
    "/estimate",
    response={
        200: EstimateOut,
        400: MessageOut,
        404: MessageOut,
        409: MessageOut,
        503: MessageOut,
    },
    throttle=[UserRateLimit("estimate", "30/m")],
)
def estimate_lesson(request: HttpRequest, course_id: Path[int], data: TopicIn) -> dict[str, Any]:
    """Say what a lesson would cost. Nothing is sent to OpenAI for this."""
    course = _course(request, course_id)
    _check_notes(course)
    _check_room(course)
    model = _model(request)
    return _estimate(model, lambda: cost_of_new(course, data.topic, model))


@router.post(
    "",
    response={
        201: LessonSummaryOut,
        400: MessageOut,
        404: MessageOut,
        409: MessageOut,
        503: MessageOut,
    },
    throttle=[UserRateLimit("lesson", "30/h")],
)
def create_lesson(request: HttpRequest, course_id: Path[int], data: LessonIn) -> Status[Lesson]:
    """Start a lesson about a topic, written in the background from the course's notes."""
    course = _course(request, course_id)
    _check_notes(course)
    model = _model(request)
    _check_agreed(model, data.agreed_model)
    with transaction.atomic():
        # Locked, so requests at the same moment can't pass the limit together.
        Course.objects.select_for_update().get(pk=course.pk)
        _check_room(course)
        lesson = Lesson.objects.create(course=course, topic=data.topic, model=model)
        tasks.enqueue(lesson.pk)
    return Status(201, lesson)


@router.get("/{int:lesson_id}", response={200: LessonOut, 404: MessageOut})
def get_lesson(request: HttpRequest, course_id: Path[int], lesson_id: Path[int]) -> dict[str, Any]:
    course = _course(request, course_id)
    lesson = get_object_or_404(Lesson, pk=lesson_id, course=course)
    parts = list(lesson.parts.all())
    ids = {pk for part in parts for p in part.paragraphs or [] for pk in p["passages"]}
    chunks = Chunk.objects.filter(note__course=course).select_related("note").in_bulk(ids)
    fields = ("id", "topic", "status", "created_at", "model", "error")
    return {
        **{name: getattr(lesson, name) for name in fields},
        "parts": [_part(part, chunks) for part in parts],
    }


def _part(part: LessonPart, chunks: dict[int, Chunk]) -> dict[str, Any]:
    """A part with its sources numbered from 1, leaving out those whose file was deleted."""
    paragraphs = part.paragraphs or []
    used = list(dict.fromkeys(pk for p in paragraphs for pk in p["passages"]))
    numbers = {pk: n for n, pk in enumerate((pk for pk in used if pk in chunks), 1)}
    return {
        "kind": part.kind,
        "heading": part.heading,
        "model": part.model,
        "written": part.paragraphs is not None,
        "paragraphs": [
            {"text": p["text"], "sources": [numbers[pk] for pk in p["passages"] if pk in numbers]}
            for p in paragraphs
        ],
        "sources": [
            {
                "number": n,
                "note_name": chunks[pk].note.name,
                "location": chunks[pk].location,
                "text": chunks[pk].text,
            }
            for pk, n in numbers.items()
        ],
        "deleted_sources": len(numbers) < len(used),
    }


@router.get(
    "/{int:lesson_id}/estimate",
    response={
        200: EstimateOut,
        400: MessageOut,
        404: MessageOut,
        409: MessageOut,
        503: MessageOut,
    },
    throttle=[UserRateLimit("estimate", "30/m")],
)
def estimate_rest(
    request: HttpRequest, course_id: Path[int], lesson_id: Path[int]
) -> dict[str, Any]:
    """Say what going on with a lesson would cost, with the model that is chosen now."""
    lesson = get_object_or_404(Lesson, pk=lesson_id, course=_course(request, course_id))
    model = _model(request)
    return _estimate(model, lambda: cost_of_rest(lesson, model))


@router.post(
    "/{int:lesson_id}/retry",
    response={202: None, 404: MessageOut, 409: MessageOut, 503: MessageOut},
    throttle=[UserRateLimit("lesson", "30/h")],
)
def retry_lesson(
    request: HttpRequest, course_id: Path[int], lesson_id: Path[int], data: AgreementIn
) -> Status[None]:
    """Go on with a lesson that failed, using the model that is chosen now.

    Also asks again whether the notes cover it: small models can be wrong, and notes get added.
    """
    lesson = get_object_or_404(Lesson, pk=lesson_id, course=_course(request, course_id))
    model = _model(request)
    _check_agreed(model, data.agreed_model)
    with transaction.atomic():
        stopped = [Lesson.Status.FAILED, Lesson.Status.NOT_COVERED]
        row = Lesson.objects.filter(pk=lesson.pk, status__in=stopped)
        if row.update(status=Lesson.Status.WRITING, error="", model=model):
            tasks.enqueue(lesson.pk)
    return Status(202, None)


@router.delete("/{int:lesson_id}", response={204: None, 404: MessageOut})
def delete_lesson(request: HttpRequest, course_id: Path[int], lesson_id: Path[int]) -> Status[None]:
    get_object_or_404(Lesson, pk=lesson_id, course=_course(request, course_id)).delete()
    return Status(204, None)
