"""Talk to the local models that write lessons. Embeddings are in notes/embeddings.py."""

import json
import time
from collections.abc import Iterator
from typing import Any

import httpx
from django.conf import settings

from ai.answers import Answer, UnusableAnswer, WriterRefused, WriterUnavailable
from ai.models import AISettings

# Room for the instructions, six passages of notes and the answer. Ollama's own default is half
# of this. More would take more memory.
CONTEXT = 8192
MAX_ANSWER = 2500
# What Ollama says if the model doesn't fit, before loading it or when the system stops it.
NO_MEMORY = ("more system memory", "signal: killed", "resource limitations")
# A computer without a graphics chip can take minutes for one part, and so can loading the model.
TIMEOUT = httpx.Timeout(900, connect=5)


def generate(model: str, instructions: str, material: str, schema: dict[str, Any]) -> Answer:
    try:
        response = httpx.post(
            f"{settings.OLLAMA_URL}/api/chat",
            json={
                "model": model,
                "messages": [
                    {"role": "system", "content": instructions},
                    {"role": "user", "content": material},
                ],
                "format": schema,
                "stream": False,
                "think": False,  # it would take several times as long
                "options": {"num_ctx": CONTEXT, "num_predict": MAX_ANSWER, "temperature": 0.2},
            },
            timeout=TIMEOUT,
        )
    except httpx.HTTPError as error:
        raise WriterUnavailable(f"Can't reach Ollama: {error!r}") from error
    if response.status_code == 404:
        raise WriterRefused("This model isn't downloaded. Download it in Settings, then try again.")
    if response.status_code != 200 and any(sign in response.text for sign in NO_MEMORY):
        raise WriterRefused(
            "There isn't enough free memory for this model. Close other programs, or choose a "
            "smaller model or GPT in Settings. Then try again."
        )
    if response.status_code != 200:
        raise WriterUnavailable(f"Ollama said {response.status_code}: {response.text[:200]}")
    body = response.json()
    tokens = body.get("prompt_eval_count", 0), body.get("eval_count", 0)
    if body.get("done_reason") != "stop":
        raise UnusableAnswer(f"Ollama stopped early: {body.get('done_reason')}", *tokens)
    return Answer(body["message"]["content"], *tokens)


def installed() -> set[str]:
    """Which of the models that students can choose are downloaded."""
    try:
        response = httpx.get(f"{settings.OLLAMA_URL}/api/tags", timeout=5)
        response.raise_for_status()
        names = {model["name"] for model in response.json()["models"]}
    except httpx.HTTPError as error:
        raise WriterUnavailable(f"Can't reach Ollama: {error!r}") from error
    return names & set(AISettings.OllamaModel.values)


def pull(model: str, seconds: float) -> Iterator[int]:
    """Download a model for a while, yielding how many percent are done.

    Ends with 100 if it's all there. If the time runs out first, the next call goes on from
    where this one stopped.
    """
    stop = time.monotonic() + seconds
    largest = 1  # the model itself, next to a few small files
    try:
        with httpx.stream(
            "POST",
            f"{settings.OLLAMA_URL}/api/pull",
            json={"model": model},
            timeout=httpx.Timeout(60, connect=5),
        ) as response:
            if response.status_code != 200:
                raise WriterUnavailable(f"Ollama said {response.status_code}")
            for line in response.iter_lines():
                event = json.loads(line)
                if error := event.get("error"):
                    if "no space left" in error:
                        raise WriterRefused(
                            "There isn't enough disk space for this model. Free some, or see "
                            '"Models on a USB stick" in the README.'
                        )
                    raise WriterUnavailable(f"Ollama couldn't download {model}: {error[:200]}")
                if event.get("status") == "success":
                    yield 100
                    return
                if (total := event.get("total", 0)) >= largest:
                    largest = total
                    yield min(99, event.get("completed", 0) * 100 // total)
                    # Only while downloading: the checks at the end would start over.
                    if time.monotonic() > stop:
                        return
    except httpx.HTTPError as error:
        raise WriterUnavailable(f"Can't reach Ollama: {error!r}") from error
    raise WriterUnavailable("Ollama stopped before the download was done")
