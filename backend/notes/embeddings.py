"""Turn text into vectors with the local model that every note and search uses."""

import httpx
from django.conf import settings

# Some models are trained to be told whether they see a passage or a question.
PREFIXES = {"nomic-embed-text": ("search_document: ", "search_query: ")}


class EmbeddingUnavailable(Exception):
    """Ollama can't be reached, or is still downloading the model. Trying later may work."""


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
    vectors: list[list[float]] = response.json()["embeddings"]
    if len(vectors) != len(texts):
        raise EmbeddingUnavailable(f"Ollama sent {len(vectors)} vectors for {len(texts)} texts")
    return vectors
