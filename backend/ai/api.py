from typing import Any

from django.db import transaction
from django.http import HttpRequest
from ninja import Router, Status
from ninja.errors import HttpError

from accounts.models import User
from accounts.schemas import MessageOut
from accounts.security import UserRateLimit, current_user
from ai import ollama, tasks
from ai.answers import WriterUnavailable
from ai.encryption import encrypt
from ai.models import AISettings, ModelDownload
from ai.openai import KeyRefused, OpenAIUnavailable, check_key
from ai.schemas import AISettingsOut, LocalModelIn, LocalModelOut, ModelIn, OpenAIKeyIn

router = Router(tags=["ai settings"])


def _locked(user: User) -> AISettings:
    """The student's settings, held until the transaction ends."""
    AISettings.objects.get_or_create(owner=user)
    return AISettings.objects.select_for_update().get(owner=user)


@router.get("", response=AISettingsOut)
def get_settings(request: HttpRequest) -> AISettings:
    user = current_user(request)
    return AISettings.objects.filter(owner=user).first() or AISettings(owner=user)


@router.put("/model", response={200: AISettingsOut, 409: MessageOut})
def choose_model(request: HttpRequest, data: ModelIn) -> AISettings:
    """Choose what writes the lessons, which also says who runs it. OpenAI needs a saved key."""
    with transaction.atomic():
        chosen = _locked(current_user(request))
        if isinstance(data.model, AISettings.OpenAIModel):
            if not chosen.has_openai_key:
                raise HttpError(409, "Add your OpenAI API key first.")
            chosen.provider = AISettings.Provider.OPENAI
            chosen.openai_model = data.model
        else:
            chosen.provider = AISettings.Provider.OLLAMA
            chosen.ollama_model = data.model
        chosen.save(update_fields=["provider", "openai_model", "ollama_model"])
    return chosen


def _new_key_version(user: User) -> int:
    """Start a change to the key. Any that started earlier and still runs is out of date."""
    with transaction.atomic():
        changing = _locked(user)
        changing.key_version += 1
        changing.save(update_fields=["key_version"])
    return changing.key_version


@router.put(
    "/openai-key",
    response={200: AISettingsOut, 400: MessageOut, 409: MessageOut, 503: MessageOut},
    throttle=[UserRateLimit("openai-key", "20/h")],
)
def save_openai_key(request: HttpRequest, data: OpenAIKeyIn) -> AISettings:
    """Check a key with OpenAI and store it encrypted, replacing any earlier one."""
    key = data.key.get_secret_value()
    version = _new_key_version(current_user(request))
    try:
        check_key(key)  # not while holding the lock, because it can take seconds
    except KeyRefused as error:
        raise HttpError(400, str(error)) from None
    except OpenAIUnavailable:
        message = "OpenAI couldn't check the key, so it wasn't saved. Try again soon."
        raise HttpError(503, message) from None
    with transaction.atomic():
        saved = _locked(current_user(request))
        if saved.key_version != version:
            message = "Another change to your key started meanwhile, so this one wasn't saved."
            raise HttpError(409, message)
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
        cleared.key_version += 1  # so a key that is still being checked isn't saved after this
        cleared.save(update_fields=["encrypted_openai_key", "provider", "key_version"])
    return cleared


def _installed() -> set[str]:
    try:
        return ollama.installed()
    except WriterUnavailable:
        message = "Ollama, which runs the local models, can't be reached. Try again soon."
        raise HttpError(503, message) from None


@router.get("/local-models", response={200: list[LocalModelOut], 503: MessageOut})
def list_local_models(request: HttpRequest) -> list[dict[str, Any]]:
    """Say which local models are downloaded, or on their way."""
    downloads = {download.model: download for download in ModelDownload.objects.all()}
    ready = _installed()  # after the downloads, or one that ends now would look missing
    models: list[dict[str, Any]] = []
    for model in AISettings.OllamaModel.values:
        if model in ready:
            models.append({"model": model, "status": "ready", "progress": 100})
        elif download := downloads.get(model):
            status = "failed" if download.error else "downloading"
            progress = {"progress": download.progress, "error": download.error}
            models.append({"model": model, "status": status, **progress})
        else:
            models.append({"model": model, "status": "missing"})
    return models


@router.post(
    "/local-models/download",
    response={202: None, 503: MessageOut},
    throttle=[UserRateLimit("download", "20/h")],
)
def download_local_model(request: HttpRequest, data: LocalModelIn) -> Status[None]:
    """Start downloading a model in the background, or go on after a problem."""
    if data.model not in _installed():
        with transaction.atomic():
            download, created = ModelDownload.objects.select_for_update().get_or_create(
                model=data.model
            )
            if created or download.error:
                download.error = ""
                download.save(update_fields=["error"])
                tasks.enqueue(data.model)
    return Status(202, None)
