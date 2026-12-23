import logging

from django.db import InterfaceError, OperationalError
from django.db.models import CharField, Exists, OuterRef, Value
from django.db.models.functions import Cast, Concat
from procrastinate import JobContext, RetryStrategy
from procrastinate.contrib.django import app
from procrastinate.contrib.django.models import ProcrastinateJob

from notes.embeddings import EmbeddingRejected, EmbeddingUnavailable
from notes.models import Note
from notes.processing import fail_note, process_note

logger = logging.getLogger(__name__)

# Waits 4, 16, 64, 256 and 1024 seconds: about 23 minutes in all, which leaves time for
# Ollama to download its model on a slow connection.
RETRIES = 5
LOCK = "note-"
TEMPORARY = (EmbeddingUnavailable, OperationalError, InterfaceError)


@app.task(
    name="notes.process",
    pass_context=True,
    retry=RetryStrategy(max_attempts=RETRIES, exponential_wait=4, retry_exceptions=TEMPORARY),
)
def process(context: JobContext, note_id: int) -> None:
    if context.job.attempts > 2 * RETRIES:  # only possible if its worker keeps dying
        fail_note(note_id, "This file couldn't be read. It may be damaged or too complex.")
        return
    try:
        if process_note(note_id):
            enqueue(note_id)  # at the back of the queue, so other notes get a turn
    except TEMPORARY as error:
        if context.job.attempts >= RETRIES:
            away = isinstance(error, EmbeddingUnavailable)
            what = "The search model isn't available." if away else "Something went wrong."
            fail_note(note_id, f"{what} Delete this file and upload it again later.")
        raise
    except EmbeddingRejected:
        raise  # already marked as failed
    except Exception:
        fail_note(note_id, "Something went wrong while reading this file.")
        raise


def enqueue(note_id: int) -> None:
    """Queue a note. In a transaction, the job is saved only if the transaction is."""
    process.configure(lock=f"{LOCK}{note_id}").defer(note_id=note_id)


@app.periodic(cron="* * * * *")
@app.task(name="notes.rescue", queueing_lock="notes.rescue", pass_context=True)
async def rescue(context: JobContext, timestamp: int) -> None:
    """Restart jobs whose worker died, which would otherwise stay "processing" forever."""
    for job in await context.app.job_manager.get_stalled_jobs():
        logger.warning("Restarting job %s, whose worker stopped", job.id)
        await context.app.job_manager.retry_job(job)


@app.periodic(cron="* * * * *")
@app.task(name="notes.fail_abandoned", queueing_lock="notes.fail_abandoned")
def fail_abandoned(timestamp: int) -> None:
    """Fail notes that no job will finish, such as when the database was down as the last one ended.

    A note is saved together with its job, and updated before the job ends, so a note that is
    processing without a job can't be a matter of timing.
    """
    lock = Concat(Value(LOCK), Cast(OuterRef("pk"), CharField()))
    job = ProcrastinateJob.objects.filter(lock=lock, status__in=["todo", "doing"])
    for pk in Note.objects.filter(~Exists(job), status=Note.Status.PROCESSING).values_list("pk"):
        logger.warning("Note %s had no job left", pk[0])
        fail_note(pk[0], "Something went wrong. Delete this file and upload it again.")
