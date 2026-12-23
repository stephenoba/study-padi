"""Split a note into passages for embedding. Runs in the limited process, on untrusted text."""

import re
from collections import deque
from collections.abc import Iterable, Iterator
from dataclasses import dataclass

# Small enough for one idea and for the embedding model's limit, in characters.
SIZE = 1200
OVERLAP = 200

# Where a sentence or line ends. It must stay linear: hostile text can repeat any character.
BREAK = re.compile(r"(?<=[.!?])\s+|\n+")


@dataclass
class Section:
    """Text from one place in a file, such as a page or a slide."""

    location: str
    text: str


def split(sections: Iterable[Section]) -> Iterator[Section]:
    """Split each page, slide or heading on its own, so a passage has one location."""
    for section in sections:
        for text in _pack(section.text):
            yield Section(section.location, text)


def _pack(text: str) -> Iterator[str]:
    """Fill passages with whole sentences, repeating the end of one at the start of the next."""
    current: deque[str] = deque()
    length = 0
    for piece in _pieces(text):
        if current and length + len(piece) > SIZE:
            if passage := "".join(current).strip():
                yield passage
            while current and (length > OVERLAP or length + len(piece) > SIZE):
                length -= len(current.popleft())
        current.append(piece)
        length += len(piece)
    if last := "".join(current).strip():
        yield last


def _pieces(text: str) -> Iterator[str]:
    """Yield sentences and lines with their spacing, cutting any that are too long alone."""
    start = 0
    for end in [*(match.end() for match in BREAK.finditer(text)), len(text)]:
        for cut in range(start, end, SIZE):
            yield text[cut : min(cut + SIZE, end)]
        start = end
