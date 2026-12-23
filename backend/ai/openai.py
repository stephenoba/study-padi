"""Talk to OpenAI with a student's own key."""

import httpx

URL = "https://api.openai.com/v1"

# From https://developers.openai.com/api/docs/guides/error-codes
REFUSALS = {
    401: "OpenAI doesn't accept this key. Copy it again, and check at OpenAI that it's active "
    "and has permission to list models.",
    403: "OpenAI refused this key. It may lack permission to list models, or OpenAI may not "
    "be offered in the region this app runs in.",
    429: "This key has reached a limit at OpenAI, such as its credit or spending limit. "
    "Check it there, then try again.",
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
