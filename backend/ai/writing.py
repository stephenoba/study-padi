"""Ask whichever model a student chose to write something. Everything else goes through here."""

from typing import Any

from cryptography.fernet import InvalidToken
from pydantic import SecretStr

from ai import ollama, openai
from ai.answers import Answer, WriterRefused
from ai.models import AISettings


def write(
    owner_id: int, model: str, instructions: str, material: str, schema: dict[str, Any]
) -> Answer:
    """Ask a model for JSON. `material` may hold untrusted text, so models get no tools.

    Raises WriterUnavailable if trying later may help, and WriterRefused if it won't.
    """
    if model in AISettings.OllamaModel.values:
        return ollama.generate(model, instructions, material, schema)
    if model not in AISettings.OpenAIModel.values:
        raise WriterRefused("This model is no longer offered. Choose another in Settings.")
    return openai.generate(_key(owner_id), model, instructions, material, schema)


def _key(owner_id: int) -> SecretStr:
    chosen = AISettings.objects.filter(owner_id=owner_id).first()
    if chosen is None or not chosen.has_openai_key:
        raise WriterRefused("GPT needs your OpenAI API key. Add it in Settings, then try again.")
    try:
        return SecretStr(chosen.openai_key())
    except InvalidToken:
        message = "Your OpenAI API key can't be read any more. Add it again in Settings."
        raise WriterRefused(message) from None
