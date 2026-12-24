import logging

from django.db import InterfaceError, OperationalError
from procrastinate import JobContext, RetryStrategy
from procrastinate.contrib.django import app

from ai.answers import WriterRefused, WriterUnavailable
from config.jobs import without_job
from lessons.models import Lesson
from lessons.writing import fail_lesson, write_next

logger = logging.getLogger(__name__)

RETRIES = 3  # after 4, 16 and 64 seconds. A student is waiting, and may be paying.
LOCK = "lesson-"
TEMPORARY = (WriterUnavailable, OperationalError, InterfaceError)


@app.task(
    name="lessons.write",
    pass_context=True,
    retry=RetryStrategy(max_attempts=RETRIES, exponential_wait=4, retry_exceptions=TEMPORARY),
)
def write(context: JobContext, lesson_id: int) -> None:
    if context.job.attempts > 2 * RETRIES:  # only possible if its worker keeps dying
        fail_lesson(lesson_id, "This lesson couldn't be written. The computer may be too busy.")
        return
    try:
        if write_next(lesson_id):
            enqueue(lesson_id)  # at the back of the queue, so others get a turn
    except WriterRefused as error:
        fail_lesson(lesson_id, str(error))
    except TEMPORARY as error:
        if context.job.attempts >= RETRIES:
            fail_lesson(lesson_id, _reason(error))
        raise
    except Exception:
        fail_lesson(lesson_id, "Something went wrong while writing this lesson.")
        raise


def _reason(error: Exception) -> str:
    if isinstance(error, WriterUnavailable):
        return error.shown
    return "Something went wrong while writing this lesson."


def enqueue(lesson_id: int) -> None:
    """Queue a lesson. In a transaction, the job is saved only if the transaction is."""
    write.configure(lock=f"{LOCK}{lesson_id}").defer(lesson_id=lesson_id)


@app.periodic(cron="* * * * *")
@app.task(name="lessons.fail_abandoned", queueing_lock="lessons.fail_abandoned")
def fail_abandoned(timestamp: int) -> None:
    """Fail lessons that no job will finish. See the same task in notes/tasks.py."""
    for lesson in without_job(Lesson.objects.filter(status=Lesson.Status.WRITING), LOCK):
        logger.warning("Lesson %s had no job left", lesson.pk)
        fail_lesson(lesson.pk, "Something went wrong while writing this lesson.")
