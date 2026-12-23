from typing import ClassVar

from django.conf import settings
from django.db import models
from django.db.models import F, Value
from django.db.models.functions import Replace, Upper


class Course(models.Model):
    """A course one student is taking. It belongs to them alone."""

    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="courses"
    )
    code = models.CharField(max_length=20)
    name = models.CharField(max_length=120)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints: ClassVar[list[models.BaseConstraint]] = [
            # "CSC 201", "csc201" and "CSC-201" are the same course to a student.
            models.UniqueConstraint(
                F("owner"),
                Upper(Replace(Replace("code", Value(" "), Value("")), Value("-"), Value(""))),
                name="course_code_unique_per_owner",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.code}: {self.name}"
