from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandParser
from django.db import transaction
from django.db.models import Exists, OuterRef, Q

from notes import tasks
from notes.models import Chunk, Note


class Command(BaseCommand):
    help = "Embed notes again that failed, or that another EMBEDDING_MODEL embedded."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument(
            "--all",
            action="store_true",
            help="Embed every note again, such as when the model changed but not its name.",
        )

    def handle(self, *args: Any, **options: Any) -> None:
        model = settings.EMBEDDING_MODEL
        if options["all"]:
            # At once, because new vectors have to match the size of those that are stored.
            Chunk.objects.update(embedding=None, embedding_model="")
        outdated = Exists(Chunk.objects.filter(note=OuterRef("pk")).exclude(embedding_model=model))
        failed = Q(status=Note.Status.FAILED)
        notes = Note.objects.filter(failed | Q(outdated, status=Note.Status.READY))
        count = 0
        for pk in list(notes.values_list("pk", flat=True)):
            with transaction.atomic():
                if Note.objects.filter(pk=pk).update(status=Note.Status.PROCESSING, error=""):
                    tasks.enqueue(pk)
                    count += 1
        self.stdout.write(f"Queued {count} notes for {model}")
