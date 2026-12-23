from django.apps import AppConfig


class AIConfig(AppConfig):
    name = "ai"

    def ready(self) -> None:
        from ai import encryption

        encryption.check_keys()
