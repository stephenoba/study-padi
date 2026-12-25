import io
import signal
import subprocess
import sys
import time
import zipfile
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from unittest.mock import Mock

import httpx
import pytest
from django.core.files.storage import default_storage
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.db import IntegrityError, OperationalError, connection, transaction
from django.test.utils import CaptureQueriesContext
from docx import Document
from pptx import Presentation
from procrastinate.contrib.django import app
from procrastinate.contrib.django.models import ProcrastinateJob
from pypdf import PdfReader, PdfWriter

from accounts.models import User
from accounts.security import UserRateLimit
from courses.models import Course
from notes import extract, processing, tasks
from notes.embeddings import EmbeddingUnavailable, embed_passages
from notes.files import display_name
from notes.models import Chunk, Note
from tests.conftest import PASSWORD, ApiClient
from tests.samples import docx, pdf, pptx

WORDS = ("stack", "queue", "cell", "treaty")


def fake_vector(text: str) -> list[float]:
    """Stand in for the model: one direction for each known word."""
    return [float(text.lower().count(word)) for word in WORDS] + [0.01]


@pytest.fixture(autouse=True)
def _media(settings: Any, tmp_path: Path) -> None:
    settings.MEDIA_ROOT = tmp_path


@pytest.fixture(autouse=True)
def _empty_queue(db: None) -> None:
    """Django doesn't manage these tables, so it doesn't empty them between tests."""
    with connection.cursor() as cursor:
        cursor.execute("TRUNCATE procrastinate_jobs, procrastinate_workers CASCADE")


@pytest.fixture(autouse=True)
def ollama(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    """Answer embedding requests, and keep them for tests to look at."""
    requests: list[dict[str, Any]] = []

    def post(url: str, json: dict[str, Any], **kwargs: Any) -> httpx.Response:
        requests.append({"url": url, **json})
        return httpx.Response(200, json={"embeddings": [fake_vector(t) for t in json["input"]]})

    monkeypatch.setattr(httpx, "post", post)
    return requests


def ollama_says(monkeypatch: pytest.MonkeyPatch, answer: httpx.Response | Exception) -> None:
    def post(*args: Any, **kwargs: Any) -> httpx.Response:
        if isinstance(answer, Exception):
            raise answer
        return answer

    monkeypatch.setattr(httpx, "post", post)


def sign_in(email: str) -> ApiClient:
    User.objects.create_user(email, PASSWORD)
    client = ApiClient()
    assert client.send("login", {"email": email, "password": PASSWORD}).status_code == 200
    return client


@pytest.fixture
def ada() -> ApiClient:
    return sign_in("ada@example.com")


@pytest.fixture
def course(ada: ApiClient) -> Course:
    return Course.objects.create(
        owner=User.objects.get(email="ada@example.com"), code="CSC 201", name="Data Structures"
    )


def upload(client: ApiClient, course_id: int, data: bytes, name: str = "notes.pdf") -> Any:
    token = client.get("/api/auth/csrf").json()["csrf_token"]
    return client.post(
        f"/api/courses/{course_id}/notes",
        {"file": SimpleUploadedFile(name, data)},
        headers={"X-CSRFToken": token},
    )


def delete(client: ApiClient, path: str) -> Any:
    token = client.get("/api/auth/csrf").json()["csrf_token"]
    return client.delete(path, headers={"X-CSRFToken": token})


def add_note(course: Course, data: bytes, kind: str) -> Note:
    note = Note(course=course, name="x", kind=kind, size=len(data), sha256=str(hash(data))[:64])
    note.file.save("x", io.BytesIO(data))
    return note


def stored_files() -> list[Path]:
    return [path for path in Path(default_storage.location).rglob("*") if path.is_file()]  # type: ignore[attr-defined]


def process_note(note_id: int) -> None:
    """Run every step, as the worker would."""
    while processing.process_note(note_id):
        pass


def run_worker() -> None:
    """Run every waiting job, the way `manage.py procrastinate worker` does."""
    with app.replace_connector(app.connector.get_worker_connector()) as worker_app:  # type: ignore[attr-defined]
        worker_app.run_worker(wait=False, install_signal_handlers=False, listen_notify=False)


# Uploading


@pytest.mark.parametrize(
    ("data", "kind"),
    [(pdf("A stack"), "pdf"), (docx(("Normal", "x")), "docx"), (pptx("x"), "pptx")],
)
def test_upload_stores_the_file_and_queues_it(
    ada: ApiClient, course: Course, data: bytes, kind: str
) -> None:
    # The name says nothing useful, so only the content can decide the kind.
    response = upload(ada, course.pk, data, "Week 1.bin")
    assert response.status_code == 201
    body = response.json()
    assert (body["name"], body["kind"], body["status"]) == ("Week 1.bin", kind, "processing")
    [path] = stored_files()
    assert path.read_bytes() == data
    assert "Week" not in str(path)
    job = ProcrastinateJob.objects.get()
    assert (job.task_name, job.args) == ("notes.process", {"note_id": body["id"]})
    assert ada.get(f"/api/courses/{course.pk}/notes").json() == [body]


def zip_of(names: dict[str, bytes]) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, content in names.items():
            archive.writestr(name, content)
    return out.getvalue()


@pytest.mark.parametrize(
    ("data", "message"),
    [
        (b"", "Upload a PDF, DOCX or PPTX file."),
        (b"just text", "Upload a PDF, DOCX or PPTX file."),
        (b"MZ\x90\x00", "Upload a PDF, DOCX or PPTX file."),
        (b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1", "Older DOC and PPT files"),
        (b"PK\x03\x04 broken", "damaged"),
        (zip_of({"readme.txt": b"x"}), "Upload a PDF, DOCX or PPTX file."),
    ],
)
def test_other_files_are_refused(ada: ApiClient, course: Course, data: bytes, message: str) -> None:
    response = upload(ada, course.pk, data)
    assert response.status_code == 400
    assert message in response.json()["detail"]
    assert not stored_files()


def test_zip_bomb_is_refused(
    ada: ApiClient, course: Course, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("notes.files.MAX_UNPACKED_BYTES", 1_000_000)
    bomb = zip_of({"word/document.xml": b"0" * 1_000_001})
    assert len(bomb) < 5_000
    response = upload(ada, course.pk, bomb)
    assert "too large once unpacked" in response.json()["detail"]


def test_large_request_is_refused_unread(ada: ApiClient, course: Course, settings: Any) -> None:
    settings.MAX_REQUEST_BYTES = 1000
    response = upload(ada, course.pk, pdf("x" * 2000))
    assert response.status_code == 413
    assert "The limit is 50 MB" in response.json()["detail"]


def test_file_over_the_limit_is_refused(ada: ApiClient, course: Course, settings: Any) -> None:
    settings.MAX_UPLOAD_MEGABYTES = 0
    assert upload(ada, course.pk, pdf("x")).status_code == 413
    assert not stored_files()


def test_zip_with_too_many_entries_is_refused(ada: ApiClient, course: Course) -> None:
    crowded = zip_of({"word/document.xml": b"", **{str(n): b"" for n in range(10_000)}})
    assert "too large once unpacked" in upload(ada, course.pk, crowded).json()["detail"]


def test_uploads_are_rate_limited(ada: ApiClient, course: Course) -> None:
    codes = [upload(ada, course.pk, b"x").status_code for _ in range(101)]
    assert set(codes[:100]) == {400}
    assert codes[100] == 429
    wait = int(upload(ada, course.pk, b"x").headers["Retry-After"])
    assert 3500 < wait <= 3600  # the page tells the student this


def test_wait_is_until_the_oldest_try_expires(monkeypatch: pytest.MonkeyPatch) -> None:
    limit = UserRateLimit("test", "2/h")
    start = time.time()
    for minutes, allowed in ((0, True), (25, True), (30, False)):
        monkeypatch.setattr(time, "time", lambda now=start + minutes * 60: now)
        assert limit.allow("a") is allowed
    assert limit.wait() == pytest.approx(30 * 60)


def test_failed_save_leaves_no_file(
    ada: ApiClient, course: Course, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(note_id: int) -> None:
        raise IntegrityError("something else")

    monkeypatch.setattr(tasks, "enqueue", broken)
    with pytest.raises(IntegrityError):
        upload(ada, course.pk, pdf("A stack"))
    assert not stored_files()


def test_a_file_named_like_a_stored_one_cannot_delete_it(
    ada: ApiClient, course: Course, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A failed save deletes its own file by name, and a student picks the name."""
    victim = add_note(course, pdf("A queue"), "pdf")
    monkeypatch.setattr(Note, "save", Mock(side_effect=IntegrityError("before it's written")))
    token = ada.get("/api/auth/csrf").json()["csrf_token"]
    for name in (victim.file.name, f"C:\\{victim.file.name}", f"../{victim.file.name}"):
        # By hand, because Django's test client tidies the name itself.
        head = f'--B\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\n'
        body = head.encode() + b"Content-Type: application/pdf\r\n\r\n" + pdf("x") + b"\r\n--B--"
        with pytest.raises(IntegrityError):
            ada.generic(
                "POST",
                f"/api/courses/{course.pk}/notes",
                body,
                content_type="multipart/form-data; boundary=B",
                headers={"X-CSRFToken": token},
            )
    assert stored_files() == [Path(victim.file.path)]


def test_same_file_twice_is_refused_and_leaves_nothing(ada: ApiClient, course: Course) -> None:
    upload(ada, course.pk, pdf("A stack"))
    response = upload(ada, course.pk, pdf("A stack"), "copy.pdf")
    assert response.status_code == 409
    assert (Note.objects.count(), ProcrastinateJob.objects.count(), len(stored_files())) == (
        1,
        1,
        1,
    )


def test_course_has_a_file_limit(
    ada: ApiClient, course: Course, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("notes.api.MAX_NOTES", 1)
    with CaptureQueriesContext(connection) as queries:
        upload(ada, course.pk, pdf("one"))
    locks = [q["sql"] for q in queries if "courses_course" in q["sql"] and "FOR UPDATE" in q["sql"]]
    assert locks  # or uploads at the same moment could pass the limit together
    assert upload(ada, course.pk, pdf("two")).status_code == 400


@pytest.mark.parametrize(
    ("name", "shown"),
    [
        ("Française.pdf", "Française.pdf"),
        ("a\u202efdp.exe", "afdp.exe"),
        ("n" * 300 + ".pdf", "n" * 251 + ".pdf"),
    ],
)
def test_names_are_tidied(ada: ApiClient, course: Course, name: str, shown: str) -> None:
    assert upload(ada, course.pk, pdf("x"), name).json()["name"] == shown


def test_a_name_with_nothing_to_show_gets_one() -> None:
    assert display_name("\u200b") == "Untitled"


# Privacy


def test_other_students_cannot_reach_notes(ada: ApiClient, course: Course) -> None:
    note_id = upload(ada, course.pk, pdf("A stack")).json()["id"]
    process_note(note_id)
    bob = sign_in("bob@example.com")
    base = f"/api/courses/{course.pk}"
    assert bob.get(base).status_code == 404
    assert bob.get(f"{base}/notes").status_code == 404
    assert bob.get(f"{base}/notes/search?q=stack").status_code == 404
    assert upload(bob, course.pk, pdf("x")).status_code == 404
    assert delete(bob, f"{base}/notes/{note_id}").status_code == 404
    own = Course.objects.create(owner=User.objects.get(email="bob@example.com"), code="B", name="B")
    assert delete(bob, f"/api/courses/{own.pk}/notes/{note_id}").status_code == 404
    assert bob.get(f"/api/courses/{own.pk}/notes/search?q=stack").json() == []
    assert Note.objects.count() == 1


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("what", ["note", "course", "account"])
def test_deleting_removes_everything(ada: ApiClient, course: Course, what: str) -> None:
    note_id = upload(ada, course.pk, pdf("A stack")).json()["id"]
    process_note(note_id)
    assert Chunk.objects.exists()
    if what == "note":
        path = f"/api/courses/{course.pk}/notes/{note_id}"
        assert delete(ada, path).status_code == 204
    elif what == "course":
        course.delete()
    else:
        User.objects.get().delete()
    assert not Note.objects.exists()
    assert not Chunk.objects.exists()
    assert not stored_files()


# Processing


def test_processing_makes_passages_with_their_page(course: Course, ollama: list[Any]) -> None:
    note = add_note(course, pdf("A stack is last in, first out.", "", "A queue is fair."), "pdf")
    process_note(note.pk)
    note.refresh_from_db()
    assert note.status == "ready"
    rows = list(note.chunks.order_by("position").values_list("location", "text", "embedding_model"))
    assert rows == [
        ("Page 1", "A stack is last in, first out.", "nomic-embed-text"),
        ("Page 3", "A queue is fair.", "nomic-embed-text"),
    ]
    assert ollama[0]["input"][0].startswith("search_document: ")
    assert ollama[0]["truncate"] is False


def test_processing_again_changes_nothing(course: Course, ollama: list[Any]) -> None:
    note = add_note(course, pdf("A stack"), "pdf")
    process_note(note.pk)
    process_note(note.pk)
    assert note.chunks.count() == 1
    assert len(ollama) == 1


@pytest.mark.django_db(transaction=True)
def test_long_notes_take_turns_and_show_progress(
    ada: ApiClient, course: Course, ollama: list[Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(processing, "BATCH", 2)
    url = f"/api/courses/{course.pk}/notes"
    long = upload(ada, course.pk, pdf(*(f"stack {n}" for n in range(5)))).json()["id"]
    upload(ada, course.pk, pdf("queue"))
    assert processing.process_note(long) is True
    assert {n["id"]: n["progress"] for n in ada.get(url).json()}[long] == 40
    assert ada.get(f"{url}/search?q=stack").json() == []  # not until all of it is ready
    run_worker()
    assert {(n["status"], n["progress"]) for n in ada.get(url).json()} == {("ready", 100)}
    sent = [[text.split(": ")[1] for text in request["input"]] for request in ollama]
    assert sent == [["stack 0", "stack 1"], ["stack 2", "stack 3"], ["queue"], ["stack 4"]]


def test_a_retry_continues_where_it_stopped(
    course: Course, ollama: list[Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(processing, "BATCH", 1)
    note = add_note(course, pdf("one", "two"), "pdf")
    processing.process_note(note.pk)
    monkeypatch.setattr(processing, "extract", None)  # it isn't read again
    process_note(note.pk)
    assert [request["input"] for request in ollama] == [
        ["search_document: one"],
        ["search_document: two"],
    ]


def test_a_note_whose_worker_stopped_at_the_very_end_is_finished(
    course: Course, ollama: list[Any]
) -> None:
    note = add_note(course, pdf("A stack"), "pdf")
    process_note(note.pk)
    Note.objects.update(status=Note.Status.PROCESSING)
    ollama.clear()
    process_note(note.pk)
    note.refresh_from_db()
    assert note.status == Note.Status.READY
    assert not ollama  # there was nothing left to ask


@pytest.mark.parametrize(
    "answer",
    [
        b"<html>",
        b"[]",
        b"{}",
        b'{"embeddings": null}',
        b'{"embeddings": [["x", 1]]}',
        b'{"embeddings": [[NaN, 1]]}',
        b'{"embeddings": [[Infinity, 1]]}',
        b'{"embeddings": [[0, 0]]}',
        b'{"embeddings": [[]]}',
        b'{"embeddings": [[1, 0], [1, 0]]}',
        # Only once they're stored, with fewer digits.
        b'{"embeddings": [[1e39, 1, 1, 1, 1]]}',
        b'{"embeddings": [[1e-60, 0, 0, 0, 0]]}',
        b'{"embeddings": [[1e-30, 1e-30, 0, 0, 0]]}',
        # The ones that are stored have five numbers.
        b'{"embeddings": [[1, 2, 3]]}',
    ],
)
def test_an_unusable_answer_from_ollama_is_worth_trying_again(
    ada: ApiClient, searchable: Course, monkeypatch: pytest.MonkeyPatch, answer: bytes
) -> None:
    ollama_says(monkeypatch, httpx.Response(200, content=answer))
    with pytest.raises(EmbeddingUnavailable):
        embed_passages(["one"])
    response = ada.get(f"/api/courses/{searchable.pk}/notes/search?q=stack")
    assert response.status_code == 503


def test_a_note_never_stores_vectors_of_another_size(
    ada: ApiClient, searchable: Course, ollama: list[Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    note = add_note(searchable, pdf("Another stack"), "pdf")
    with monkeypatch.context() as patch:
        ollama_says(patch, httpx.Response(200, json={"embeddings": [[1, 2, 3]]}))
        with pytest.raises(EmbeddingUnavailable):
            process_note(note.pk)
    response = ada.get(f"/api/courses/{searchable.pk}/notes/search?q=stack")
    assert response.status_code == 200
    process_note(note.pk)
    note.refresh_from_db()
    assert note.status == Note.Status.READY


def test_vectors_of_different_sizes_are_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    ollama_says(monkeypatch, httpx.Response(200, json={"embeddings": [[1, 0], [1]]}))
    with pytest.raises(EmbeddingUnavailable):
        embed_passages(["one", "two"])


@pytest.mark.parametrize(
    ("data", "kind", "message"),
    [
        (pdf(""), "pdf", "No text was found"),
        (b"%PDF-1.4 nonsense", "pdf", "couldn't be read"),
        (zip_of({"word/document.xml": b"<bad"}), "docx", "couldn't be read"),
    ],
)
def test_unreadable_files_fail_with_a_reason(
    course: Course, data: bytes, kind: str, message: str, caplog: pytest.LogCaptureFixture
) -> None:
    note = add_note(course, data, kind)
    process_note(note.pk)
    note.refresh_from_db()
    assert note.status == "failed"
    assert message in note.error
    assert f"Can't read {kind}" in caplog.text
    assert "Error" in caplog.text or "Unreadable" in caplog.text


def test_missing_file_is_reported(course: Course) -> None:
    note = add_note(course, pdf("A stack"), "pdf")
    default_storage.delete(note.file.name)
    with pytest.raises(FileNotFoundError):
        process_note(note.pk)
    note.refresh_from_db()
    assert "file is missing" in note.error


def test_deleted_note_is_skipped(course: Course) -> None:
    process_note(12345)


def test_note_deleted_while_embedding_stays_deleted(
    course: Course, monkeypatch: pytest.MonkeyPatch
) -> None:
    note = add_note(course, pdf("A stack"), "pdf")

    def embed(texts: list[str]) -> list[list[float]]:
        Note.objects.all().delete()
        return [fake_vector(text) for text in texts]

    monkeypatch.setattr("notes.processing.embed_passages", embed)
    process_note(note.pk)
    assert not Chunk.objects.exists()


# The queue


@pytest.mark.django_db(transaction=True)
def test_job_is_saved_only_with_its_note(course: Course) -> None:
    with pytest.raises(RuntimeError), transaction.atomic():
        note = add_note(course, pdf("A stack"), "pdf")
        tasks.enqueue(note.pk)
        assert ProcrastinateJob.objects.count() == 1
        raise RuntimeError
    assert not ProcrastinateJob.objects.exists()


@pytest.mark.django_db(transaction=True)
def test_worker_processes_an_upload(ada: ApiClient, course: Course) -> None:
    upload(ada, course.pk, pdf("A stack"))
    run_worker()
    assert ada.get(f"/api/courses/{course.pk}/notes").json()[0]["status"] == "ready"


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize(
    "answer", [httpx.ConnectError("down"), httpx.Response(404, json={"error": "model not found"})]
)
def test_ollama_being_away_is_retried_then_reported(
    course: Course, monkeypatch: pytest.MonkeyPatch, answer: httpx.Response | Exception
) -> None:
    ollama_says(monkeypatch, answer)
    note = add_note(course, pdf("A stack"), "pdf")
    tasks.enqueue(note.pk)
    jobs = ProcrastinateJob.objects.filter(task_name="notes.process")
    run_worker()
    note.refresh_from_db()
    assert (note.status, jobs.get().status) == ("processing", "todo")

    # Skip the waiting, up to the last try.
    with connection.cursor() as cursor:
        cursor.execute(
            "UPDATE procrastinate_jobs SET attempts = %s, scheduled_at = NULL", [tasks.RETRIES]
        )
    run_worker()
    note.refresh_from_db()
    assert (note.status, jobs.get().status) == ("failed", "failed")
    assert "search model isn't available" in note.error


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize(
    ("answer", "message"),
    [
        (httpx.Response(400, json={"error": "too long"}), "couldn't be processed"),
        (ZeroDivisionError(), "Something went wrong"),
    ],
)
def test_other_failures_are_reported_at_once(
    course: Course, monkeypatch: pytest.MonkeyPatch, answer: Any, message: str
) -> None:
    ollama_says(monkeypatch, answer)
    note = add_note(course, pdf("A stack"), "pdf")
    tasks.enqueue(note.pk)
    run_worker()
    note.refresh_from_db()
    assert note.status == "failed"
    assert message in note.error


def test_recovery_runs_on_a_schedule() -> None:
    scheduled = {task.task.name for task in app.periodic_registry.periodic_tasks.values()}
    abandoned = {"notes.fail_abandoned", "lessons.fail_abandoned", "ai.fail_abandoned"}
    assert scheduled == {"notes.rescue", *abandoned}


@pytest.mark.django_db(transaction=True)
def test_job_of_a_dead_worker_is_restarted(course: Course) -> None:
    note = add_note(course, pdf("A stack"), "pdf")
    tasks.enqueue(note.pk)
    with connection.cursor() as cursor:  # what a killed worker leaves behind
        cursor.execute(
            "INSERT INTO procrastinate_workers (last_heartbeat) "
            "VALUES (now() - interval '1 hour') RETURNING id"
        )
        [worker] = cursor.fetchone()
        cursor.execute("UPDATE procrastinate_jobs SET status = 'doing', worker_id = %s", [worker])
    app.configure_task("notes.rescue").defer(timestamp=0)
    run_worker()
    run_worker()
    note.refresh_from_db()
    assert note.status == "ready"


@pytest.mark.django_db(transaction=True)
def test_file_that_keeps_killing_its_worker_is_given_up_on(course: Course) -> None:
    note = add_note(course, pdf("A stack"), "pdf")
    tasks.enqueue(note.pk)
    with connection.cursor() as cursor:
        cursor.execute("UPDATE procrastinate_jobs SET attempts = %s", [2 * tasks.RETRIES + 1])
    run_worker()
    note.refresh_from_db()
    assert note.status == "failed"


@pytest.mark.django_db(transaction=True)
def test_note_is_not_stuck_if_the_database_was_down_at_the_end(
    course: Course, monkeypatch: pytest.MonkeyPatch
) -> None:
    def down(*args: Any) -> None:
        raise OperationalError("the connection is closed")

    waiting = add_note(course, pdf("A queue"), "pdf")
    note = add_note(course, pdf("A stack"), "pdf")
    tasks.enqueue(note.pk)
    with connection.cursor() as cursor:
        cursor.execute("UPDATE procrastinate_jobs SET attempts = %s", [tasks.RETRIES])
    with monkeypatch.context() as patch:
        patch.setattr(tasks, "process_note", down)
        patch.setattr(tasks, "fail_note", down)
        patch.setattr(tasks, "fail_abandoned", None)
        run_worker()
    tasks.enqueue(waiting.pk)
    tasks.fail_abandoned(timestamp=0)
    note.refresh_from_db()
    waiting.refresh_from_db()
    assert (note.status, waiting.status) == ("failed", "processing")


# Search


@pytest.fixture
def searchable(course: Course) -> Iterator[Course]:
    process_note(
        add_note(course, pptx("The cell wall", "A stack of plates", "The treaty"), "pptx").pk
    )
    yield course


def test_search_ranks_by_meaning(ada: ApiClient, searchable: Course, ollama: list[Any]) -> None:
    response = ada.get(f"/api/courses/{searchable.pk}/notes/search", {"q": " what is a stack? "})
    best = response.json()[0]
    assert (best["location"], best["text"], best["note_name"]) == (
        "Slide 2",
        "A stack of plates",
        "x",
    )
    assert best["score"] > 0.99
    assert ollama[-1]["input"] == ["search_query: what is a stack?"]


def test_search_ignores_other_courses(ada: ApiClient, searchable: Course) -> None:
    other = Course.objects.create(owner=searchable.owner, code="BIO", name="B")
    process_note(add_note(other, pdf("stack stack"), "pdf").pk)
    found = ada.get(f"/api/courses/{searchable.pk}/notes/search?q=stack").json()
    assert {passage["location"] for passage in found} == {"Slide 1", "Slide 2", "Slide 3"}


def test_search_never_leaves_out_outdated_notes_silently(
    ada: ApiClient, searchable: Course, settings: Any
) -> None:
    settings.EMBEDDING_MODEL = "another-model"
    process_note(add_note(searchable, pdf("A treaty"), "pdf").pk)
    response = ada.get(f"/api/courses/{searchable.pk}/notes/search?q=stack")
    assert response.status_code == 503
    assert "embedded again" in response.json()["detail"]


@pytest.mark.parametrize("q", ["", " ", "%00", "x" * 501])
def test_empty_or_long_searches_are_refused(ada: ApiClient, searchable: Course, q: str) -> None:
    code = ada.get(f"/api/courses/{searchable.pk}/notes/search?q={q}").status_code
    assert code in {400, 422}


def test_search_says_when_ollama_is_away(
    ada: ApiClient, searchable: Course, monkeypatch: pytest.MonkeyPatch
) -> None:
    ollama_says(monkeypatch, httpx.ConnectError("down"))
    response = ada.get(f"/api/courses/{searchable.pk}/notes/search?q=stack")
    assert response.status_code == 503


def test_changing_the_model_queues_notes_again(
    ada: ApiClient, searchable: Course, settings: Any
) -> None:
    call_command("reembed")
    assert not ProcrastinateJob.objects.exists()
    settings.EMBEDDING_MODEL = "another-model"
    response = ada.get(f"/api/courses/{searchable.pk}/notes/search?q=stack")
    assert (response.status_code, "embedded again" in response.json()["detail"]) == (503, True)
    call_command("reembed")
    note = Note.objects.get()
    assert note.status == "processing"
    assert ProcrastinateJob.objects.get().args == {"note_id": note.pk}
    process_note(note.pk)
    assert set(note.chunks.values_list("embedding_model", flat=True)) == {"another-model"}


# Extraction


@pytest.mark.django_db(transaction=True)
def test_reembed_can_redo_everything_after_the_same_model_changed(
    ada: ApiClient, searchable: Course, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = f"/api/courses/{searchable.pk}/notes/search?q=stack"

    def longer(url: str, json: dict[str, Any], **kwargs: Any) -> httpx.Response:
        vectors = [[*fake_vector(text), 1.0] for text in json["input"]]
        return httpx.Response(200, json={"embeddings": vectors})

    monkeypatch.setattr(httpx, "post", longer)
    assert ada.get(path).status_code == 503
    call_command("reembed")
    assert ada.get(path).status_code == 503  # the name is the same, so nothing looks outdated
    call_command("reembed", "--all")
    run_worker()
    assert "stack" in ada.get(path).json()[0]["text"]


def test_reembed_recovers_notes_that_failed(searchable: Course, settings: Any) -> None:
    settings.EMBEDDING_MODEL = "another-model"
    Note.objects.update(status="failed", error="The search model isn't available.")
    call_command("reembed")
    note = Note.objects.get()
    assert (note.status, note.error) == ("processing", "")
    assert ProcrastinateJob.objects.count() == 1


def test_reembed_recovers_notes_that_failed_partway(
    searchable: Course, settings: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(processing, "BATCH", 1)
    settings.EMBEDDING_MODEL = "another-model"
    call_command("reembed")
    note = Note.objects.get()
    assert processing.process_note(note.pk) is True
    processing.fail_note(note.pk, "The search model isn't available.")
    call_command("reembed")
    process_note(note.pk)
    note.refresh_from_db()
    assert note.status == "ready"
    assert set(note.chunks.values_list("embedding_model", flat=True)) == {"another-model"}


def read(tmp_path: Path, data: bytes, kind: str) -> list[tuple[str, str]]:
    path = tmp_path / "file"
    path.write_bytes(data)
    return [(s.location, s.text) for s in extract.extract(path, kind)]


def test_docx_is_split_by_heading_and_keeps_tables(tmp_path: Path) -> None:
    document = Document(
        io.BytesIO(docx(("Normal", "Intro"), ("Heading 1", "Stacks"), ("Normal", "Last in.")))
    )
    table = document.add_table(rows=1, cols=3)
    table.cell(0, 0).text = "push"
    table.cell(0, 1).merge(table.cell(0, 2)).text = "adds"
    out = io.BytesIO()
    document.save(out)
    assert read(tmp_path, out.getvalue(), "docx") == [
        ("Start", "Intro"),
        ("Stacks", "Stacks\nLast in.\npush | adds"),
    ]


def test_pptx_reads_groups_tables_and_speaker_notes(tmp_path: Path) -> None:
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    group = slide.shapes.add_group_shape()
    group.shapes.add_textbox(0, 0, 9, 9).text_frame.text = "in a group"
    slide.shapes.add_table(1, 1, 0, 0, 9, 9).table.cell(0, 0).text = "in a table"
    slide.notes_slide.notes_text_frame.text = "said aloud"
    out = io.BytesIO()
    deck.save(out)
    assert read(tmp_path, out.getvalue(), "pptx") == [
        ("Slide 1", "in a group\nin a table\nsaid aloud")
    ]


def encrypted(user: str, algorithm: str) -> bytes:
    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(pdf("secret"))))
    writer.encrypt(user, owner_password="owner", algorithm=algorithm)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


@pytest.mark.parametrize("algorithm", ["RC4-128", "AES-128", "AES-256"])
def test_only_pdfs_that_need_a_password_are_refused(tmp_path: Path, algorithm: str) -> None:
    with pytest.raises(extract.Unreadable, match="has a password"):
        read(tmp_path, encrypted("password", algorithm), "pdf")
    # Limits on printing or copying alone don't stop anyone from opening it.
    assert read(tmp_path, encrypted("", algorithm), "pdf") == [("Page 1", "secret")]


def run_limited(patch: str) -> int:
    """Run the parser process with something changed inside it."""
    code = f"import sys, notes.extract as e\n{patch}\nsys.argv = ['x', 'pdf', 'x']\ne.main()"
    command = [sys.executable, "-c", code]
    return subprocess.run(command, capture_output=True, check=False, timeout=20).returncode


def test_parser_has_a_time_limit() -> None:
    patch = "e.SECONDS = 1\ndef loop(path):\n  while True: pass\ne.READERS['pdf'] = loop"
    assert run_limited(patch) in {-signal.SIGXCPU, -signal.SIGKILL}


@pytest.mark.skipif(sys.platform != "linux", reason="macOS can't limit memory")
def test_parser_has_a_memory_limit() -> None:
    assert run_limited("e.READERS['pdf'] = lambda path: [bytearray(2 * e.MEMORY_BYTES)]") == 1


@pytest.mark.parametrize(
    ("limit", "data", "kind", "message"),
    [
        ("MAX_PASSAGES", docx(("Heading 1", "a"), ("Heading 1", "b")), "docx", "too much text"),
        ("MAX_PAGES", pdf("a", "b"), "pdf", "more than 1 pages"),
    ],
)
def test_files_have_a_size_limit(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    limit: str,
    data: bytes,
    kind: str,
    message: str,
) -> None:
    path = tmp_path / "file"
    path.write_bytes(data)
    monkeypatch.setattr(extract, limit, 2)
    assert extract.read(path, kind)
    monkeypatch.setattr(extract, limit, 1)
    with pytest.raises(extract.Unreadable, match=message):
        extract.read(path, kind)


def test_endless_parsing_is_stopped(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(extract, "SECONDS", -29.99)
    with pytest.raises(extract.Unreadable, match="too long"):
        read(tmp_path, pdf("x"), "pdf")


def test_the_parser_gets_no_secrets(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    seen: dict[str, Any] = {}
    real = subprocess.run

    def run(*args: Any, **kwargs: Any) -> Any:
        seen.update(kwargs["env"])
        return real(*args, **kwargs)

    monkeypatch.setenv("SECRET_KEY", "hidden")
    monkeypatch.setattr(subprocess, "run", run)
    read(tmp_path, pdf("x"), "pdf")
    assert set(seen) == {"PYTHONDONTWRITEBYTECODE"}


def test_text_is_cleaned() -> None:
    assert extract.clean("a\x00b \u00a0 c\r\n\r\n\r\n d\ud800\ve") == "ab c\n\nd\ne"


def test_files_are_never_served(ada: ApiClient, course: Course) -> None:
    upload(ada, course.pk, pdf("A stack"))
    name = Note.objects.get().file.name
    for address in (f"/{name}", f"/media/{name}", f"/static/{name}", f"/api/{name}"):
        assert ada.get(address).status_code == 404
