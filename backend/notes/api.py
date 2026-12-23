from typing import Annotated, Any

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Count, Q, QuerySet
from django.db.models.functions import Greatest
from django.http import HttpRequest
from django.shortcuts import get_object_or_404
from ninja import File, Path, Query, Router, Status
from ninja.errors import HttpError
from ninja.files import UploadedFile

from accounts.schemas import MessageOut
from accounts.security import UserRateLimit, current_user
from courses.models import Course
from notes import tasks
from notes.embeddings import EmbeddingRejected, EmbeddingUnavailable
from notes.files import UnsupportedFile, checksum, detect_kind, display_name
from notes.models import Note
from notes.schemas import NoteOut, PassageOut
from notes.search import OutdatedEmbeddings, search

MAX_NOTES = 200

router = Router(tags=["notes"])


def _course(request: HttpRequest, course_id: int) -> Course:
    """Someone else's course looks the same as one that doesn't exist."""
    return get_object_or_404(Course, pk=course_id, owner=current_user(request))


@router.get("", response=list[NoteOut])
def list_notes(request: HttpRequest, course_id: Path[int]) -> QuerySet[Note]:
    done = Count("chunks", filter=Q(chunks__embedding_model=settings.EMBEDDING_MODEL))
    progress = done * 100 / Greatest(Count("chunks"), 1)
    notes = _course(request, course_id).notes.annotate(progress=progress)
    return notes.order_by("-created_at", "-id")


@router.post(
    "",
    response={201: NoteOut, 400: MessageOut, 404: MessageOut, 409: MessageOut, 413: MessageOut},
    throttle=[UserRateLimit("upload", "100/h")],
)
def upload_note(
    request: HttpRequest, course_id: Path[int], file: File[UploadedFile]
) -> Status[Note]:
    """Store a PDF, DOCX or PPTX file and queue it for reading."""
    course = _course(request, course_id)
    if (file.size or 0) > settings.MAX_UPLOAD_MEGABYTES * 1024 * 1024:
        megabytes = settings.MAX_UPLOAD_MEGABYTES
        raise HttpError(413, f"This file is too large. The limit is {megabytes} MB.")
    try:
        kind = detect_kind(file)
    except UnsupportedFile as error:
        raise HttpError(400, str(error)) from error
    note = Note(
        course=course,
        name=display_name(file.name),
        kind=kind,
        size=file.size or 0,
        sha256=checksum(file),
    )
    try:
        with transaction.atomic():
            # Locked, so uploads at the same moment can't pass the limit together.
            Course.objects.select_for_update().get(pk=course.pk)
            if course.notes.count() >= MAX_NOTES:
                raise HttpError(400, f"A course can have up to {MAX_NOTES} files.")
            note.file = file
            note.save()
            tasks.enqueue(note.pk)
    except Exception as error:
        # The file is written before the row, so a failed save would leave it behind.
        # Until it's written, the name is still the one the student gave.
        if note.file.name and note.file.name.startswith("notes/"):
            note.file.storage.delete(note.file.name)
        if isinstance(error, IntegrityError) and "note_unique_per_course" in str(error):
            raise HttpError(409, "This file is already in the course.") from None
        raise
    return Status(201, note)


@router.delete("/{int:note_id}", response={204: None, 404: MessageOut})
def delete_note(request: HttpRequest, course_id: Path[int], note_id: Path[int]) -> Status[None]:
    """Delete a note with its file, text and embeddings."""
    get_object_or_404(Note, pk=note_id, course=_course(request, course_id)).delete()
    return Status(204, None)


@router.get(
    "/search",
    response={200: list[PassageOut], 400: MessageOut, 404: MessageOut, 503: MessageOut},
    throttle=[UserRateLimit("search", "60/m")],
)
def search_notes(
    request: HttpRequest,
    course_id: Path[int],
    q: Annotated[str, Query(min_length=1, max_length=500)],
) -> list[dict[str, Any]]:
    """Find the passages in the course's notes that best match a question."""
    course = _course(request, course_id)
    question = " ".join(q.replace("\x00", " ").split())
    if not question:
        raise HttpError(400, "Type something to search for.")
    try:
        passages = search(course, question)
    except EmbeddingUnavailable:
        raise HttpError(503, "Search isn't available right now. Try again soon.") from None
    except OutdatedEmbeddings:
        message = "The search model has changed, so these notes need to be embedded again."
        raise HttpError(503, message) from None
    except EmbeddingRejected:
        raise HttpError(400, "That search couldn't be understood. Try a shorter one.") from None
    return [
        {
            "note_id": passage.note_id,
            "note_name": passage.note.name,
            "location": passage.location,
            "text": passage.text,
            "score": round(1 - passage.distance, 4),  # type: ignore[attr-defined]
        }
        for passage in passages
    ]
