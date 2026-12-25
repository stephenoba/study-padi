"""Turn text into vectors with the local model that every note and search uses."""

from array import array
from typing import Any

import httpx
from django.conf import settings
from pydantic import FiniteFloat, TypeAdapter, ValidationError

from notes.models import Chunk

# Some models are trained to be told whether they see a passage or a question.
PREFIXES = {"nomic-embed-text": ("search_document: ", "search_query: ")}


VECTORS = TypeAdapter(list[list[FiniteFloat]])


class EmbeddingUnavailable(Exception):
    """Ollama can't be reached, is still downloading the model, or sent something unusable.

    Trying later may work.
    """


class EmbeddingRejected(Exception):
    """Ollama refused the text. Trying again won't help."""


def embed_passages(texts: list[str]) -> list[list[float]]:
    # A slow computer can take minutes, and so can loading the model.
    prefix = _prefixes()[0]
    return _embed([prefix + text for text in texts], timeout=300)


def embed_question(text: str) -> list[float]:
    return _embed([_prefixes()[1] + text], timeout=30)[0]


def _prefixes() -> tuple[str, str]:
    return PREFIXES.get(settings.EMBEDDING_MODEL.split(":")[0], ("", ""))


def _embed(texts: list[str], timeout: float) -> list[list[float]]:
    try:
        response = httpx.post(
            f"{settings.OLLAMA_URL}/api/embed",
            json={"model": settings.EMBEDDING_MODEL, "input": texts, "truncate": False},
            timeout=httpx.Timeout(timeout, connect=5),
        )
    except httpx.HTTPError as error:
        raise EmbeddingUnavailable(f"Can't reach Ollama: {error!r}") from error
    if response.status_code == 400:
        raise EmbeddingRejected(response.text[:500])
    if response.status_code != 200:  # 404 means the model isn't downloaded yet
        raise EmbeddingUnavailable(f"Ollama said {response.status_code}: {response.text[:200]}")
    try:
        # As the database keeps them, which can turn a large number into infinity or a small one
        # into zero.
        vectors = [array("f", v).tolist() for v in VECTORS.validate_python(_vectors(response))]
    except ValidationError as error:
        # Without the details, which name every number that's wrong.
        problems = error.error_count()
        raise EmbeddingUnavailable(f"Ollama's answer has {problems} problems") from None
    if len(vectors) != len(texts):
        raise EmbeddingUnavailable(f"Ollama sent {len(vectors)} vectors for {len(texts)} texts")
    # One without a direction can't be compared, and one of another size breaks every search.
    sizes = {len(vector) for vector in vectors} | _stored_size()
    if len(sizes) > 1:
        raise EmbeddingUnavailable(f"Ollama's vectors differ in size: {sorted(sizes)}")
    # The square of a length, which the database works out with as few digits. Not true for NaN.
    if not all(1e-30 < sum(x * x for x in v) < 1e30 for v in vectors):
        raise EmbeddingUnavailable("Ollama sent vectors that can't be compared")
    return vectors


def _vectors(response: httpx.Response) -> Any:
    try:
        return response.json()["embeddings"]
    except (ValueError, KeyError, TypeError):
        return None


def _stored_size() -> set[int]:
    """How long this model's vectors are, or nothing if there are none yet."""
    known = Chunk.objects.filter(embedding_model=settings.EMBEDDING_MODEL, embedding__isnull=False)
    stored = known.values_list("embedding", flat=True)[:1]
    return {len(vector) for vector in stored}
