import unicodedata
from typing import Annotated

from ninja import Schema
from pydantic import AfterValidator


def _tidy(value: str, label: str, max_length: int) -> str:
    value = " ".join(unicodedata.normalize("NFC", value).split())
    # Control characters and broken halves of characters, which Postgres can't store.
    if any(unicodedata.category(char) in {"Cc", "Cs"} for char in value):
        raise ValueError(f"The course {label} has characters that can't be saved.")
    # Counts invisible characters as blank.
    if not any(char.isprintable() and not char.isspace() for char in value):
        raise ValueError(f"Enter the course {label}.")
    if not any(char.isalnum() for char in value):
        raise ValueError(f"The course {label} needs at least one letter or digit.")
    if len(value) > max_length:
        raise ValueError(f"Keep the course {label} to {max_length} characters or fewer.")
    return value


def _code(value: str) -> str:
    """Tidy a code so that copies pasted from a PDF or Word file match typed ones."""
    value = unicodedata.normalize("NFKC", value)
    value = "".join(char for char in value if unicodedata.category(char) != "Cf")  # invisible
    value = "".join(
        "-" if unicodedata.category(char) == "Pd" or char == "\u2212" else char for char in value
    )
    # Uppercase before the length check, since it can make the text longer.
    return _tidy(value.upper(), "code", 20)


def _name(value: str) -> str:
    return _tidy(value, "name", 120)


class CourseIn(Schema):
    code: Annotated[str, AfterValidator(_code)]
    name: Annotated[str, AfterValidator(_name)]


class CourseOut(Schema):
    id: int
    code: str
    name: str


class CourseSummaryOut(CourseOut):
    """A course with how many of its files are in each state."""

    files_ready: int
    files_processing: int
    files_failed: int
