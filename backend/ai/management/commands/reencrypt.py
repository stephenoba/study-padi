from typing import Any

from cryptography.fernet import InvalidToken
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from ai.encryption import reencrypt
from ai.models import AISettings


class Command(BaseCommand):
    help = "Encrypt stored API keys again with the first of ENCRYPTION_KEYS."

    def handle(self, *args: Any, **options: Any) -> None:
        count = 0
        unreadable = []
        with transaction.atomic():
            for row in AISettings.objects.select_for_update().exclude(encrypted_openai_key=""):
                try:
                    row.encrypted_openai_key = reencrypt(row.encrypted_openai_key)
                except InvalidToken:
                    unreadable.append(row.pk)
                    continue
                row.save(update_fields=["encrypted_openai_key"])
                count += 1
        self.stdout.write(f"Encrypted {count} again.")
        if unreadable:
            raise CommandError(
                "None of ENCRYPTION_KEYS can read the API keys in these AISettings rows: "
                f"{unreadable}. Add the key that made them and run this again. If it's lost, "
                "those students have to save their API key again."
            )
        self.stdout.write("The other keys can be removed now.")
