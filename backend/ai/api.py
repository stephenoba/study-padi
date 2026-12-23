from django.db import transaction
from django.http import HttpRequest
from ninja import Router
from ninja.errors import HttpError

from accounts.models import User
from accounts.schemas import MessageOut
from accounts.security import UserRateLimit, current_user
from ai.encryption import encrypt
from ai.models import AISettings
from ai.openai import KeyRefused, OpenAIUnavailable, check_key
from ai.schemas import AISettingsOut, OpenAIKeyIn, ProviderIn

router = Router(tags=["ai settings"])


def _locked(user: User) -> AISettings:
    """The student's settings, held until the transaction ends."""
    AISettings.objects.get_or_create(owner=user)
    return AISettings.objects.select_for_update().get(owner=user)


@router.get("", response=AISettingsOut)
def get_settings(request: HttpRequest) -> AISettings:
    user = current_user(request)
    return AISettings.objects.filter(owner=user).first() or AISettings(owner=user)


@router.put("/provider", response={200: AISettingsOut, 409: MessageOut})
def choose_provider(request: HttpRequest, data: ProviderIn) -> AISettings:
    """Choose what writes the lessons. OpenAI needs a saved key."""
    with transaction.atomic():
        chosen = _locked(current_user(request))
        if data.provider == AISettings.Provider.OPENAI and not chosen.has_openai_key:
            raise HttpError(409, "Add your OpenAI API key first.")
        chosen.provider = data.provider
        chosen.save(update_fields=["provider"])
    return chosen


@router.put(
    "/openai-key",
    response={200: AISettingsOut, 400: MessageOut, 503: MessageOut},
    throttle=[UserRateLimit("openai-key", "20/h")],
)
def save_openai_key(request: HttpRequest, data: OpenAIKeyIn) -> AISettings:
    """Check a key with OpenAI and store it encrypted, replacing any earlier one."""
    key = data.key.get_secret_value()
    try:
        check_key(key)
    except KeyRefused as error:
        raise HttpError(400, str(error)) from None
    except OpenAIUnavailable:
        message = "OpenAI couldn't check the key, so it wasn't saved. Try again soon."
        raise HttpError(503, message) from None
    with transaction.atomic():
        saved = _locked(current_user(request))
        saved.encrypted_openai_key = encrypt(key)
        saved.save(update_fields=["encrypted_openai_key"])
    return saved


@router.delete("/openai-key", response=AISettingsOut)
def delete_openai_key(request: HttpRequest) -> AISettings:
    """Forget the key. Lessons go back to the local model, which needs none."""
    with transaction.atomic():
        cleared = _locked(current_user(request))
        cleared.encrypted_openai_key = ""
        cleared.provider = AISettings.Provider.OLLAMA
        cleared.save(update_fields=["encrypted_openai_key", "provider"])
    return cleared
