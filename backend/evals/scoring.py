"""Simple checks of whether a text is supported by the notes. tests/test_scoring.py tests them.

They compare words, so they catch clear failures and can be wrong about a single paragraph.
"""

import re

SMALL = (
    "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen "
    "fifteen sixteen seventeen eighteen nineteen"
).split()
TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split()
VALUES = {word: n for n, word in enumerate(SMALL)} | {w: 10 * n for n, w in enumerate(TENS, 2)}


def numbers(text: str) -> set[int]:
    """Every whole number in a text, whether it says 200, two hundred or 1,200."""
    found = {int(n) for n in re.findall(r"\d+", re.sub(r"(?<=\d),(?=\d{3})", "", text))}
    thousands, current = 0, None  # of the number being read, such as "two thousand and five"
    for word in [*re.findall(r"[a-z]+|[^\sa-z-]", text.lower()), ""]:
        if word in VALUES:
            value = VALUES[word]
            # "Twenty" and "hundred" take a smaller number after them. "Two" starts another.
            joins = current is not None and (
                current % 100 == 0 or (current % 10 == 0 and current % 100 > 10 and value < 10)
            )
            if current is not None and not joins:
                found.add(thousands + current)
                thousands, current = 0, None
            current = (current or 0) + value
        elif word == "hundred":
            if current is not None and current > 100:  # "one hundred and two hundred" are two
                found.add(thousands + current - current % 100)
                thousands, current = 0, current % 100
            current = (current or 1) * 100
        elif word == "thousand":
            thousands, current = (current or 1) * 1000, 0
        elif word != "and" and current is not None:
            found.add(thousands + current)
            thousands, current = 0, None
    return found


def new_numbers(text: str, notes: str) -> list[int]:
    """Numbers that the notes don't have. Small ones are mostly just counting."""
    return sorted(n for n in numbers(text) - numbers(notes) if n > 10)


def new_names(text: str, notes: str) -> list[str]:
    """Capitalized words that the notes don't have, except where a sentence starts."""
    known = {word.lower() for word in re.findall(r"[^\W\d_]+", notes)}
    names = re.findall(r"(?<=[\w,;] )[A-Z][a-z]{2,}", text)
    return [n for n in dict.fromkeys(names) if not {n.lower(), n.lower().rstrip("s")} & known]


def _stems(text: str) -> set[str]:
    """Longer words, cut short so that "collides" and "collision" are alike."""
    return {word[:5] for word in re.findall(r"[^\W\d_]{5,}", text.lower())}


def cites_its_source(text: str, cited: list[str], passages: list[str]) -> bool:
    """Whether the cited passages are about as close to the text as the closest one there is."""
    said = _stems(text)
    closest = max(len(said & _stems(passage)) for passage in passages)
    in_cited = len(said & _stems(" ".join(cited)))
    return in_cited >= max(1, 0.7 * closest)
