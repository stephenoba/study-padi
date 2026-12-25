"""Turn an uploaded note into searchable passages. The job queue only calls this."""

import shutil
import tempfile
from pathlib import Path

from django.conf import settings
from django.db import transaction

from notes.embeddings import EmbeddingRejected, embed_passages
from notes.extract import Unreadable, extract
from notes.models import Chunk, Note

BATCH = 4  # searches wait while a batch is embedded, so keep it to a second or two


def process_note(note_id: int) -> bool:
    """Do the next step of reading and embedding a note. Returns whether there is more to do.

    Working in small steps lets other notes have their turn, and keeps what's done if a worker
    stops. A step is safe to run again. Raises EmbeddingUnavailable if it's worth trying later.
    """
    note = Note.objects.filter(pk=note_id, status=Note.Status.PROCESSING).first()
    if note is None:
        return False  # deleted, or already finished
    try:
        if not note.chunks.exists():
            _read(note)
        return _embed_batch(note_id)
    except Unreadable as error:
        fail_note(note_id, str(error))
        return False
    except EmbeddingRejected:
        fail_note(note_id, "This file's text couldn't be processed.")
        raise
    except FileNotFoundError:
        fail_note(note_id, "The uploaded file is missing. Delete this note and upload it again.")
        raise


def _read(note: Note) -> None:
    """Store the note's passages, without embeddings yet."""
    # A copy, because storage may one day not be a local disk.
    with tempfile.NamedTemporaryFile() as copy:
        with note.file.open("rb") as original:
            shutil.copyfileobj(original, copy)
        copy.flush()
        passages = extract(Path(copy.name), note.kind)
    with transaction.atomic():
        locked = Note.objects.select_for_update().filter(pk=note.pk).first()
        if locked is None or locked.chunks.exists():
            return
        Chunk.objects.bulk_create(
            [
                Chunk(note=note, position=position, location=passage.location, text=passage.text)
                for position, passage in enumerate(passages)
            ],
            batch_size=500,
        )


def _embed_batch(note_id: int) -> bool:
    model = settings.EMBEDDING_MODEL
    waiting = Chunk.objects.filter(note_id=note_id).exclude(embedding_model=model)
    chunks = list(waiting.order_by("position")[:BATCH])
    # None are left if a worker stopped just before it marked the note as ready.
    vectors = embed_passages([c.text for c in chunks]) if chunks else []
    for chunk, vector in zip(chunks, vectors, strict=True):
        chunk.embedding, chunk.embedding_model = vector, model
    # If the note was deleted meanwhile, its passages are gone and this changes nothing.
    Chunk.objects.bulk_update(chunks, ["embedding", "embedding_model"])
    if waiting.exists():
        return True
    Note.objects.filter(pk=note_id).update(status=Note.Status.READY, error="")
    return False


def fail_note(note_id: int, message: str) -> None:
    Note.objects.filter(pk=note_id).update(status=Note.Status.FAILED, error=message)
