"""Read the text out of an uploaded file, as passages ready for embedding.

The parsers handle files from strangers, so they run in a separate process with limits on
time and memory, and without this app's environment. Run as `python -m notes.extract`.
This module must not import Django.
"""

import json
import logging
import re
import resource
import subprocess
import sys
import unicodedata
from collections.abc import Iterable, Iterator
from dataclasses import asdict
from pathlib import Path
from typing import Any

from notes.chunking import Section, split

logger = logging.getLogger(__name__)

SECONDS = 120
MEMORY_BYTES = 1536 * 1024 * 1024
MAX_PASSAGES = 5_000  # each up to 1,200 characters
MAX_PAGES = 3_000


class Unreadable(Exception):
    """The message is fit to show to the student."""


def extract(path: Path, kind: str) -> list[Section]:
    """Read a file in a separate, limited process."""
    try:
        result = subprocess.run(  # noqa: S603 - fixed command, no shell
            [sys.executable, "-m", "notes.extract", kind, str(path)],
            cwd=Path(__file__).resolve().parent.parent,
            env={"PYTHONDONTWRITEBYTECODE": "1"},
            capture_output=True,
            timeout=SECONDS + 30,
            check=False,
        )
    except subprocess.TimeoutExpired as error:
        raise Unreadable("This file took too long to read. Try splitting it up.") from error
    output = json.loads(result.stdout) if result.returncode == 0 else {}
    if "passages" not in output:
        # The student sees a short message, so keep the parser's own reason here.
        reason = result.stderr.decode(errors="replace")[-500:].strip()
        logger.warning("Can't read %s (exit %s): %s", kind, result.returncode, reason)
    if result.returncode != 0:
        # Killed by a limit, or a crash in a parser.
        raise Unreadable("This file couldn't be read. It may be damaged or too complex.")
    if "error" in output:
        raise Unreadable(output["error"])
    return [Section(**passage) for passage in output["passages"]]


def _pdf(path: Path) -> Iterator[Section]:
    from pypdf import PdfReader
    from pypdf.errors import PyPdfError

    try:
        reader = PdfReader(path)
        if reader.is_encrypted and not reader.decrypt(""):
            raise Unreadable("This PDF has a password. Remove it and upload the file again.")
        if len(reader.pages) > MAX_PAGES:
            raise Unreadable(f"This PDF has more than {MAX_PAGES:,} pages. Try splitting it up.")
        for number, page in enumerate(reader.pages, 1):
            yield Section(f"Page {number}", page.extract_text())
    except PyPdfError as error:
        raise Unreadable("This PDF couldn't be read. It may be damaged.") from error


def _docx(path: Path) -> Iterator[Section]:
    from docx import Document
    from docx.table import Table

    location, lines = "Start", list[str]()
    for block in Document(str(path)).iter_inner_content():
        if isinstance(block, Table):
            lines += _table_lines(block)
            continue
        style = block.style.name if block.style is not None else ""
        if style and re.match(r"Heading \d|Title", style) and block.text.strip():
            yield Section(location, "\n".join(lines))
            location, lines = block.text.strip(), []
        lines.append(block.text)
    yield Section(location, "\n".join(lines))


def _pptx(path: Path) -> Iterator[Section]:
    from pptx import Presentation

    for number, slide in enumerate(Presentation(str(path)).slides, 1):
        lines = list(_shape_lines(slide.shapes))
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame is not None:
            lines.append(slide.notes_slide.notes_text_frame.text)
        yield Section(f"Slide {number}", "\n".join(lines))


def _shape_lines(shapes: Iterable[Any]) -> Iterator[str]:
    for shape in shapes:
        if hasattr(shape, "shapes"):  # a group
            yield from _shape_lines(shape.shapes)
        elif getattr(shape, "has_table", False):
            yield from _table_lines(shape.table)
        elif shape.has_text_frame:
            yield shape.text_frame.text


def _table_lines(table: Any) -> Iterator[str]:
    for row in table.rows:
        cells: list[str] = []
        for cell in row.cells:  # merged cells come up once for each column they cover
            text = cell.text.strip()
            if text and (not cells or cells[-1] != text):
                cells.append(text)
        yield " | ".join(cells)


READERS = {"pdf": _pdf, "docx": _docx, "pptx": _pptx}


def clean(text: str) -> str:
    """Drop what Postgres can't store, and the odd spacing that parsers leave behind."""
    text = unicodedata.normalize("NFC", text.replace("\r\n", "\n").replace("\v", "\n"))
    text = "".join(c for c in text if c in "\n\t" or unicodedata.category(c) not in {"Cc", "Cs"})
    text = re.sub(r"[^\S\n]+", " ", text)
    return re.sub(r" ?\n ?(?:\n ?)+", "\n\n", text).strip()


def read(path: Path, kind: str) -> list[Section]:
    passages = []
    for passage in split(_cleaned(READERS[kind](path))):
        passages.append(passage)
        if len(passages) > MAX_PASSAGES:
            raise Unreadable("This file has too much text. Try splitting it up.")
    if not any(any(c.isalnum() for c in passage.text) for passage in passages):
        raise Unreadable(
            "No text was found. If this is a scan or photos of notes, it can't be read yet."
        )
    return passages


def _cleaned(sections: Iterable[Section]) -> Iterator[Section]:
    for section in sections:
        yield Section(clean(section.location).replace("\n", " ")[:200], clean(section.text))


def main() -> None:
    resource.setrlimit(resource.RLIMIT_CPU, (SECONDS, SECONDS))
    if sys.platform == "linux":  # macOS doesn't support this limit
        resource.setrlimit(resource.RLIMIT_AS, (MEMORY_BYTES, MEMORY_BYTES))
    kind, path = sys.argv[1:]
    try:
        output: dict[str, Any] = {"passages": [asdict(p) for p in read(Path(path), kind)]}
    except Unreadable as error:
        print(repr(error.__cause__ or error), file=sys.stderr)
        output = {"error": str(error)}
    json.dump(output, sys.stdout)


if __name__ == "__main__":
    main()
