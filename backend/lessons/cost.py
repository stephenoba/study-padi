"""Estimate what a lesson will cost, before anything is sent to OpenAI."""

import json
from dataclasses import dataclass
from typing import Any

from ai.models import AISettings
from ai.openai import MAX_OUTPUT_TOKENS
from ai.prices import dollars
from courses.models import Course
from lessons.models import Lesson, LessonPart
from lessons.prompts import (
    INSTRUCTIONS,
    MAX_PARTS,
    PLAN,
    RELEVANT,
    material,
    part_schema,
    plan_schema,
    relevant_schema,
)
from lessons.writing import find, tokens
from notes.models import Chunk

USUAL_PARTS = 4
# For each request, with the reasoning that is billed but never shown. A cautious guess: the
# lessons eval prints what they really use.
USUAL_OUTPUT = 2000


@dataclass
class Cost:
    """Tokens and US dollars for a usual lesson, and dollars for the longest one."""

    input_tokens: int
    output_tokens: int
    dollars: float
    max_dollars: float


def cost_of_new(course: Course, topic: str, model: str) -> Cost | None:
    """None if the model is free. Raises the same errors as writing the lesson would."""
    if model not in AISettings.OpenAIModel.values:
        return None
    texts = [passage.text for passage in find(course, topic)]
    planning = [
        _size(RELEVANT, texts, relevant_schema(len(texts)), topic=topic),
        _size(PLAN, texts, plan_schema(len(texts)), topic=topic),
    ]
    # Which passages and headings a part gets isn't known yet, so count all of them for each.
    outline = [topic] * MAX_PARTS
    part = max(_part_size(kind, texts, topic, outline, topic) for kind in LessonPart.Kind)
    return _cost(model, planning + [part] * USUAL_PARTS, planning + [part] * MAX_PARTS)


def cost_of_rest(lesson: Lesson, model: str) -> Cost | None:
    """What is left of a lesson that stopped. None if that is free."""
    if model not in AISettings.OpenAIModel.values:
        return None
    parts = list(lesson.parts.all())
    outline = [part.heading for part in parts]
    sizes = []
    for part in parts:
        if part.paragraphs is not None:
            continue
        chunks = Chunk.objects.filter(pk__in=part.planned_from, note__course=lesson.course)
        # Without any, its file was deleted, and the part is left out.
        if texts := list(chunks.values_list("text", flat=True)):
            kind = LessonPart.Kind(part.kind)
            sizes.append(_part_size(kind, texts, lesson.topic, outline, part.heading))
    if sizes:
        return _cost(model, sizes, sizes)
    if any(part.paragraphs is not None for part in parts):
        return None  # everything that can be written is there
    return cost_of_new(lesson.course, lesson.topic, model)


def _part_size(
    kind: LessonPart.Kind, texts: list[str], topic: str, outline: list[str], heading: str
) -> float:
    about = {"topic": topic, "outline": outline, "heading": heading}
    return _size(INSTRUCTIONS[kind], texts, part_schema(len(texts)), **about)


def _size(instructions: str, texts: list[str], schema: dict[str, Any], **about: Any) -> float:
    return tokens(instructions) + tokens(material(texts, **about)) + tokens(json.dumps(schema))


def _cost(model: str, usual: list[float], longest: list[float]) -> Cost:
    tokens_in, tokens_out = sum(usual), len(usual) * USUAL_OUTPUT
    return Cost(
        input_tokens=round(tokens_in),
        output_tokens=tokens_out,
        dollars=dollars(model, tokens_in, tokens_out),
        max_dollars=dollars(model, sum(longest), len(longest) * MAX_OUTPUT_TOKENS),
    )
