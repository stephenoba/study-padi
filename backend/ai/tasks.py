import logging

from django.db import InterfaceError, OperationalError
from procrastinate import JobContext, RetryStrategy
from procrastinate.contrib.django import app

from ai import ollama
from ai.answers import WriterRefused, WriterUnavailable
from ai.models import ModelDownload
from config.jobs import without_job

logger = logging.getLogger(__name__)

RETRIES = 3  # after 4, 16 and 64 seconds, while the page still says "Downloading"
LOCK = "download-"
STEP = 20  # seconds, so notes and lessons don't wait for the whole download


@app.task(
    name="ai.download",
    pass_context=True,
    retry=RetryStrategy(
        max_attempts=RETRIES,
        exponential_wait=4,
        retry_exceptions=(WriterUnavailable, OperationalError, InterfaceError),
    ),
)
def download(context: JobContext, model: str) -> None:
    """Download some more of a model, and queue the rest."""
    row = ModelDownload.objects.filter(model=model)
    if context.job.attempts > 2 * RETRIES:  # only possible if its worker keeps dying
        row.update(error="The download stopped. The computer may be too busy. Try again.")
        return
    try:
        for percent in ollama.pull(model, STEP):
            # Starting again repeats a little, and the number shouldn't go down.
            row.filter(progress__lt=percent).update(progress=percent)
            if percent == 100:
                row.delete()
                return
    except WriterRefused as error:
        row.update(error=str(error))
        return
    except Exception as error:
        temporary = isinstance(error, WriterUnavailable | OperationalError | InterfaceError)
        if not temporary or context.job.attempts >= RETRIES:
            row.update(error="The download stopped. Check your internet connection and try again.")
        raise
    if row.exists():
        enqueue(model)


def enqueue(model: str) -> None:
    download.configure(lock=f"{LOCK}{model}").defer(model=model)


@app.periodic(cron="* * * * *")
@app.task(name="ai.fail_abandoned", queueing_lock="ai.fail_abandoned")
def fail_abandoned(timestamp: int) -> None:
    for row in without_job(ModelDownload.objects.filter(error=""), LOCK, "model"):
        logger.warning("Download of %s had no job left", row.model)
        ModelDownload.objects.filter(pk=row.pk).update(error="The download stopped. Try again.")
