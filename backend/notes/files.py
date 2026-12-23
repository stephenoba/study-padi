"""Work out what an uploaded file really is. Its name and claimed type prove nothing."""

import hashlib
import unicodedata
import zipfile
from collections.abc import Iterator
from typing import IO

from notes.models import Note

MAX_UNPACKED_BYTES = 300 * 1024 * 1024
MAX_ENTRIES = 10_000


class UnsupportedFile(Exception):
    """The message is fit to show to the student."""


def detect_kind(file: IO[bytes]) -> Note.Kind:
    file.seek(0)
    start = file.read(1024)
    if b"%PDF-" in start:
        return Note.Kind.PDF
    if start.startswith(b"\xd0\xcf\x11\xe0"):
        raise UnsupportedFile(
            "Older DOC and PPT files, and password-protected ones, can't be read yet. "
            "Save it as DOCX, PPTX or PDF without a password and upload that."
        )
    if start.startswith(b"PK"):
        return _detect_office(file)
    raise UnsupportedFile("Upload a PDF, DOCX or PPTX file.")


def _detect_office(file: IO[bytes]) -> Note.Kind:
    # Count the entries before ZipFile builds an object for each one.
    file.seek(0)
    if sum(block.count(b"PK\x01\x02") for block in _blocks(file)) > MAX_ENTRIES:
        raise UnsupportedFile("This file is too large once unpacked.")
    file.seek(0)
    try:
        with zipfile.ZipFile(file) as archive:
            entries = archive.infolist()
    except (zipfile.BadZipFile, ValueError, NotImplementedError, OSError) as error:
        raise UnsupportedFile("This file is damaged. Try saving it again.") from error
    if sum(entry.file_size for entry in entries) > MAX_UNPACKED_BYTES:
        raise UnsupportedFile("This file is too large once unpacked.")
    names = {entry.filename for entry in entries}
    if "word/document.xml" in names:
        return Note.Kind.DOCX
    if "ppt/presentation.xml" in names:
        return Note.Kind.PPTX
    raise UnsupportedFile("Upload a PDF, DOCX or PPTX file.")


def _blocks(file: IO[bytes]) -> Iterator[bytes]:
    while block := file.read(1024 * 1024):
        yield block


def checksum(file: IO[bytes]) -> str:
    file.seek(0)
    digest = hashlib.sha256()
    for block in _blocks(file):
        digest.update(block)
    file.seek(0)
    return digest.hexdigest()


def display_name(name: str | None) -> str:
    """Tidy a file name for showing. It's never used as a path."""
    text = unicodedata.normalize("NFC", name or "")
    text = "".join(c for c in text if unicodedata.category(c) not in {"Cc", "Cf", "Cs"}).strip()
    if len(text) > 255:
        stem, dot, extension = text.rpartition(".")
        keep = 255 - len(dot + extension)
        text = stem[:keep] + dot + extension if stem and keep > 0 else text[:255]
    return text or "Untitled"
