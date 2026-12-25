from typing import ClassVar

from django.conf import settings
from django.db import models
from django.db.models import Q

from ai.encryption import decrypt


class AISettings(models.Model):
    """Which model writes a student's lessons. Without a row, it's the local one."""

    class Provider(models.TextChoices):
        OLLAMA = "ollama"
        OPENAI = "openai"

    # The name OpenAI and Ollama know each model by. frontend/src/models.ts describes them.
    class OpenAIModel(models.TextChoices):
        LUNA = "gpt-6-luna"
        TERRA = "gpt-6.1-terra"

    class OllamaModel(models.TextChoices):
        GEMMA_E4B = "gemma4:e4b"
        GEMMA_E2B = "gemma4:e2b"

    owner = models.OneToOneField(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="ai_settings"
    )
    provider = models.CharField(max_length=10, choices=Provider, default=Provider.OLLAMA)
    # One for each provider, so going back to one brings back the model picked there.
    openai_model = models.CharField(max_length=50, choices=OpenAIModel, default=OpenAIModel.LUNA)
    ollama_model = models.CharField(
        max_length=50, choices=OllamaModel, default=OllamaModel.GEMMA_E4B
    )
    encrypted_openai_key = models.TextField(blank=True)
    # Counts the times the key was saved, deleted or sent to be checked. A check takes a while,
    # and by its end this says whether the student has changed their mind.
    key_version = models.PositiveIntegerField(default=0)

    class Meta:
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.CheckConstraint(
                condition=~Q(provider="openai") | ~Q(encrypted_openai_key=""),
                name="openai_needs_a_key",
            ),
        ]

    def __str__(self) -> str:
        return f"AI settings {self.pk}"

    @property
    def model(self) -> str:
        """The model in use."""
        is_openai = self.provider == self.Provider.OPENAI
        return self.openai_model if is_openai else self.ollama_model

    @property
    def has_openai_key(self) -> bool:
        return self.encrypted_openai_key != ""

    def openai_key(self) -> str:
        """The key itself. Only for calling OpenAI: never return, log or store it."""
        return decrypt(self.encrypted_openai_key)


class ModelDownload(models.Model):
    """A local model on its way. Everyone shares the models, so it belongs to no one."""

    model = models.CharField(max_length=50, unique=True)
    progress = models.PositiveSmallIntegerField(default=0)  # percent
    error = models.CharField(max_length=300, blank=True)  # it stopped, and won't go on by itself

    def __str__(self) -> str:
        return f"{self.model} ({self.progress}%)"
