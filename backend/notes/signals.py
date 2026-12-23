from typing import Any

from django.db import transaction
from django.db.models.signals import post_delete
from django.dispatch import receiver

from notes.models import Note


@receiver(post_delete, sender=Note)
def delete_file(instance: Note, **kwargs: Any) -> None:
    """Remove the file with its note, also when a whole course or account is deleted."""
    storage, name = instance.file.storage, instance.file.name
    if name:
        transaction.on_commit(lambda: storage.delete(name), robust=True)
