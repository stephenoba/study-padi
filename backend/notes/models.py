import uuid
from typing import ClassVar

from django.db import models
from pgvector.django import VectorField

from courses.models import Course


def _path(note: "Note", filename: str) -> str:
    """Store files under a random name, so nothing the student typed reaches the disk."""
    return f"notes/{uuid.uuid4().hex}"


class Note(models.Model):
    """A file a student uploaded to one of their courses."""

    class Kind(models.TextChoices):
        PDF = "pdf"
        DOCX = "docx"
        PPTX = "pptx"

    class Status(models.TextChoices):
        PROCESSING = "processing"
        READY = "ready"
        FAILED = "failed"

    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name="notes")
    name = models.CharField(max_length=255)
    kind = models.CharField(max_length=4, choices=Kind)
    file = models.FileField(upload_to=_path)
    size = models.PositiveBigIntegerField()
    sha256 = models.CharField(max_length=64)
    status = models.CharField(max_length=10, choices=Status, default=Status.PROCESSING)
    error = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.UniqueConstraint(fields=["course", "sha256"], name="note_unique_per_course"),
        ]

    def __str__(self) -> str:
        return self.name


class Chunk(models.Model):
    """A passage of a note, small enough to embed and to hand to a model."""

    note = models.ForeignKey(Note, on_delete=models.CASCADE, related_name="chunks")
    position = models.PositiveIntegerField()
    location = models.CharField(max_length=200)  # such as "Page 3"
    text = models.TextField()
    # No fixed size, so the embedding model can change without changing the table. Search
    # compares only within one course, which is fast enough without a vector index.
    embedding = VectorField(null=True)  # until its turn comes
    embedding_model = models.CharField(max_length=100, blank=True)

    class Meta:
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.UniqueConstraint(fields=["note", "position"], name="chunk_position_unique"),
        ]

    def __str__(self) -> str:
        return f"{self.location} ({self.position})"
