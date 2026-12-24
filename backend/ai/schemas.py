import re
from typing import Annotated, Literal

from ninja import Schema
from pydantic import AfterValidator, SecretStr

from ai.models import AISettings


def _openai_key(value: SecretStr) -> SecretStr:
    key = value.get_secret_value().strip()
    # Also keeps out anything that can't be sent in a header.
    if not re.fullmatch(r"sk-[A-Za-z0-9_-]{17,497}", key):
        raise ValueError("This isn't an OpenAI API key. They start with sk- and have no spaces.")
    return SecretStr(key)


class OpenAIKeyIn(Schema):
    key: Annotated[SecretStr, AfterValidator(_openai_key)]


class ModelIn(Schema):
    model: AISettings.OpenAIModel | AISettings.OllamaModel


class AISettingsOut(Schema):
    """Says whether there is a key, and never anything about it."""

    provider: AISettings.Provider
    openai_model: AISettings.OpenAIModel
    ollama_model: AISettings.OllamaModel
    has_openai_key: bool


class LocalModelIn(Schema):
    model: AISettings.OllamaModel


class LocalModelOut(Schema):
    model: AISettings.OllamaModel
    status: Literal["ready", "missing", "downloading", "failed"]
    progress: int = 0
    error: str = ""
