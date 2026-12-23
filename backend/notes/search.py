from django.conf import settings
from pgvector.django import CosineDistance

from courses.models import Course
from notes.embeddings import embed_question
from notes.models import Chunk, Note


class OutdatedEmbeddings(Exception):
    """EMBEDDING_MODEL changed, and `manage.py reembed` hasn't run since."""


def search(course: Course, question: str, limit: int = 5) -> list[Chunk]:
    """Return the course's passages closest in meaning to the question, best first.

    Each has a `distance`: 0 is the same direction, 2 the opposite.
    """
    # Vectors from another model mean something else, so they're never compared.
    ready = Chunk.objects.filter(note__course=course, note__status=Note.Status.READY)
    if ready.exclude(embedding_model=settings.EMBEDDING_MODEL).exists():
        raise OutdatedEmbeddings
    if not ready.exists():
        return []
    distance = CosineDistance("embedding", embed_question(question))
    return list(
        ready.filter(embedding_model=settings.EMBEDDING_MODEL)
        .select_related("note")
        .annotate(distance=distance)
        .order_by("distance", "id")[:limit]
    )
