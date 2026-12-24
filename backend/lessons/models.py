from typing import ClassVar

from django.db import models

from courses.models import Course


class Lesson(models.Model):
    """What a student asked to learn, written from the notes of one course."""

    class Status(models.TextChoices):
        WRITING = "writing"
        READY = "ready"
        NOT_COVERED = "not_covered"  # the notes say nothing about it
        FAILED = "failed"

    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name="lessons")
    topic = models.CharField(max_length=200)
    model = models.CharField(max_length=50)  # writes the parts that are still missing
    status = models.CharField(max_length=12, choices=Status, default=Status.WRITING)
    error = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self) -> str:
        return self.topic


class LessonPart(models.Model):
    """One small piece of a lesson. The plan makes them all, and then they're written in turn."""

    class Kind(models.TextChoices):
        EXPLANATION = "explanation"
        EXAMPLE = "example"

    lesson = models.ForeignKey(Lesson, on_delete=models.CASCADE, related_name="parts")
    position = models.PositiveSmallIntegerField()
    kind = models.CharField(max_length=11, choices=Kind)
    heading = models.CharField(max_length=200)
    planned_from = models.JSONField(default=list)  # chunk ids. Only these are shown to the model
    # [{"text": "...", "passages": [chunk ids]}]. The passages themselves stay in the notes, so
    # deleting a file deletes its text.
    paragraphs = models.JSONField(null=True)  # until it's written
    model = models.CharField(max_length=50, blank=True)  # that wrote it

    class Meta:
        ordering: ClassVar[list[str]] = ["position"]
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.UniqueConstraint(fields=["lesson", "position"], name="part_position_unique"),
        ]

    def __str__(self) -> str:
        return self.heading
