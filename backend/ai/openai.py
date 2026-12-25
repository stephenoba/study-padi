"""Talk to OpenAI with a student's own key."""

from typing import Any

import httpx
from pydantic import SecretStr

from ai.answers import Answer, UnusableAnswer, WriterBusy, WriterRefused, WriterUnavailable

URL = "https://api.openai.com/v1"
MAX_OUTPUT_TOKENS = 5000  # for one answer, with its reasoning, which is billed too

# From https://developers.openai.com/api/docs/guides/error-codes
# When checking a key, before it's saved.
REFUSALS = {
    401: "OpenAI doesn't accept this key. Copy it again, and check at OpenAI that it's active "
    "and has permission to list models.",
    403: "OpenAI refused this key. It may lack permission to list models, or OpenAI may not "
    "be offered in the region this app runs in.",
    429: "This key has reached a limit at OpenAI, such as its credit or spending limit. "
    "Check it there, then try again.",
}

# When writing, with a key that passed that check.
WRITING_REFUSALS = {
    401: "OpenAI doesn't accept your API key any more. Check at OpenAI that it's active, or "
    "replace it in Settings.",
    403: "OpenAI won't let your API key write. If the key is restricted, give it permission for "
    "model requests at OpenAI. OpenAI may also not be offered in the region this app runs in.",
}

# What a 429 says when waiting won't help. The others mean "too fast".
SPENT = {
    "credit_balance_exhausted",
    "insufficient_quota",
    "organization_spend_limit_exceeded",
    "project_spend_limit_exceeded",
    "api_key_spend_limit_exceeded",
    "organization_usage_limit_exceeded",
}


class KeyRefused(Exception):
    """OpenAI won't accept the key. The message is fit to show."""


class OpenAIUnavailable(Exception):
    """OpenAI can't be reached or is too busy. Trying later may work."""


def check_key(key: str) -> None:
    """Ask for the list of models, which is free and needs a working key."""
    try:
        response = httpx.get(
            f"{URL}/models", headers={"Authorization": f"Bearer {key}"}, timeout=10
        )
    except httpx.HTTPError:
        # Without the cause, whose request holds the key.
        raise OpenAIUnavailable from None
    if response.status_code in REFUSALS:
        raise KeyRefused(REFUSALS[response.status_code])
    if response.status_code != 200:
        raise OpenAIUnavailable


def generate(
    key: SecretStr, model: str, instructions: str, material: str, schema: dict[str, Any]
) -> Answer:
    """The key is a SecretStr so that no traceback can show it."""
    try:
        response = httpx.post(
            f"{URL}/responses",
            headers={"Authorization": f"Bearer {key.get_secret_value()}"},
            json={
                "model": model,
                "instructions": instructions,
                "input": material,
                "text": {
                    "format": {
                        "type": "json_schema",
                        "name": "answer",
                        "schema": schema,
                        "strict": True,
                    }
                },
                "reasoning": {"effort": "low"},
                "max_output_tokens": MAX_OUTPUT_TOKENS,
                "store": False,  # or OpenAI would keep the notes with the answer
            },
            timeout=httpx.Timeout(180, connect=10),
        )
    except httpx.HTTPError:
        # Without the cause, whose request holds the key.
        raise WriterUnavailable("Can't reach OpenAI") from None
    if response.status_code != 200:
        raise _problem(response)
    body = response.json()
    usage = body.get("usage") or {}
    tokens = usage.get("input_tokens", 0), usage.get("output_tokens", 0)
    if body.get("status") != "completed":
        raise UnusableAnswer(f"OpenAI's answer was {body.get('status')}", *tokens)
    content = [part for item in body["output"] for part in item.get("content") or []]
    if any(part["type"] == "refusal" for part in content):
        raise WriterRefused("GPT declined to write this. Try another topic.")
    return Answer(
        "".join(part["text"] for part in content if part["type"] == "output_text"), *tokens
    )


def _problem(response: httpx.Response) -> Exception:
    status = response.status_code
    try:
        code = str(response.json()["error"]["code"])
    except (ValueError, KeyError, TypeError):
        code = ""
    if code == "model_not_found":
        message = "Your OpenAI account can't use this model. Choose another in Settings."
        return WriterRefused(message)
    if code in SPENT:
        return WriterRefused(REFUSALS[429])
    if status in WRITING_REFUSALS:
        return WriterRefused(WRITING_REFUSALS[status])
    if status == 429:
        return WriterBusy(f"OpenAI said {status} {code}")
    if status in (408, 409) or status >= 500:
        return WriterUnavailable(f"OpenAI said {status} {code}")
    return WriterRefused(f"OpenAI couldn't handle this request ({code or status}).")
