from typing import Any
from unittest.mock import patch

import pytest
from django.db import IntegrityError, connection, transaction
from django.test.utils import CaptureQueriesContext

from accounts.models import User
from courses.models import Course
from notes.models import Note
from tests.conftest import PASSWORD, ApiClient

COURSES = "/api/courses"


def sign_in(email: str) -> ApiClient:
    User.objects.create_user(email, PASSWORD)
    client = ApiClient()
    assert client.send("login", {"email": email, "password": PASSWORD}).status_code == 200
    return client


@pytest.fixture
def ada() -> ApiClient:
    return sign_in("ada@example.com")


def create(client: ApiClient, code: Any = "CSC 201", name: Any = "Data Structures") -> Any:
    return client.send(COURSES, {"code": code, "name": name})


def listed(client: ApiClient) -> list[str]:
    return [course["code"] for course in client.get(COURSES).json()]


def test_create_and_list(ada: ApiClient) -> None:
    response = create(ada, "  csc   201 ", " Data  Structures ")
    assert response.status_code == 201
    course = {"id": Course.objects.get().pk, "code": "CSC 201", "name": "Data Structures"}
    assert response.json() == course
    no_files = {"files_ready": 0, "files_processing": 0, "files_failed": 0}
    assert ada.get(COURSES).json() == [course | no_files]


def test_list_is_sorted_by_code(ada: ApiClient) -> None:
    for code in ("MTH 101", "BIO 110", "CSC 201"):
        create(ada, code)
    assert listed(ada) == ["BIO 110", "CSC 201", "MTH 101"]


def test_students_see_only_their_own_courses(ada: ApiClient) -> None:
    bob = sign_in("bob@example.com")
    create(ada, "CSC 201")
    assert listed(bob) == []
    assert create(bob, "CSC 201").status_code == 201
    create(bob, "MTH 101")
    assert listed(ada) == ["CSC 201"]
    assert listed(bob) == ["CSC 201", "MTH 101"]


def add_files(course: Course, *statuses: str) -> None:
    for n, status in enumerate(statuses):
        Note.objects.create(
            course=course, name="x.pdf", kind="pdf", size=1, sha256=f"{n}", status=status
        )


def test_list_counts_the_files_of_each_course_by_state(ada: ApiClient) -> None:
    bob = sign_in("bob@example.com")
    for client in (ada, bob):
        create(client, "CSC 201")
        create(client, "MTH 101")
    csc, mth = Course.objects.filter(owner__email="ada@example.com").order_by("code")
    add_files(csc, "ready", "ready", "ready", "processing", "processing", "failed")
    add_files(mth, "failed")

    def counts(client: ApiClient) -> list[tuple[int, int, int]]:
        return [
            (course["files_ready"], course["files_processing"], course["files_failed"])
            for course in client.get(COURSES).json()
        ]

    assert counts(ada) == [(3, 2, 1), (0, 0, 1)]
    assert counts(bob) == [(0, 0, 0), (0, 0, 0)]  # the same codes, but another student's files


def test_listing_takes_as_many_queries_for_many_courses_as_for_one(
    ada: ApiClient, django_assert_num_queries: Any
) -> None:
    create(ada, "CSC 0")
    with CaptureQueriesContext(connection) as one:
        ada.get(COURSES)
    queries = len(one)  # read now, since the next request clears the log
    for n in range(1, 5):
        create(ada, f"CSC {n}")
    add_files(Course.objects.get(code="CSC 3"), "ready", "failed")
    with django_assert_num_queries(queries):
        ada.get(COURSES)


def test_owner_cannot_be_chosen(ada: ApiClient) -> None:
    bob = User.objects.create_user("bob@example.com", PASSWORD)
    body = {"code": "CSC 201", "name": "X", "owner": bob.pk, "owner_id": bob.pk}
    assert ada.send(COURSES, body).status_code == 201
    assert Course.objects.get().owner.email == "ada@example.com"


@pytest.mark.parametrize(
    "again",
    [
        "CSC 201",
        "csc201",
        "Csc-201",
        " c s c 2 0 1 ",
        "CSC\u00a0201",  # the rest is what pasting from documents can bring
        "CSC\u2011201",
        "CSC\u2013201",
        "CSC\u2212201",
        "\ufeffCSC\u200b2\u00ad01",
        "\uff23SC 201",
    ],
)
def test_same_code_is_refused_however_it_is_typed(ada: ApiClient, again: str) -> None:
    create(ada, "CSC 201")
    response = create(ada, again, "Another name")
    assert response.status_code == 409
    assert response.json() == {"detail": "You already have a course with this code."}
    assert Course.objects.count() == 1


@pytest.mark.parametrize(
    ("field", "value", "message"),
    [
        ("code", "", "Enter the course code."),
        ("code", " \t\n ", "Enter the course code."),
        ("code", "\u200b", "Enter the course code."),
        ("code", "---", "at least one letter or digit"),
        ("code", "A\ud800", "can't be saved"),
        ("code", "C" * 21, "20 characters or fewer"),
        ("code", "\u00df" * 11, "20 characters or fewer"),  # becomes 22 in uppercase
        ("code", "CSC\x00201", "can't be saved"),
        ("name", "", "Enter the course name."),
        ("name", "N" * 121, "120 characters or fewer"),
        ("name", "Data\x00", "can't be saved"),
        ("name", None, ""),
        ("name", 5, ""),
        ("name", "\u200b", "Enter the course name."),
        ("name", "\U0001f4da", "at least one letter or digit"),
        ("name", "A\ud800", "can't be saved"),
        ("name", "\ud800", "can't be saved"),
    ],
)
def test_bad_input_is_explained_on_its_field(
    ada: ApiClient, field: str, value: Any, message: str
) -> None:
    response = ada.send(COURSES, {"code": "CSC 201", "name": "Data Structures", field: value})
    assert response.status_code == 422
    [error] = response.json()["detail"]
    assert error["loc"][-1] == field
    assert message in error["msg"]
    assert not Course.objects.exists()


@pytest.mark.parametrize("name", ["N" * 120, "Français avancé", "日本語 I", "C++ & <b>HTML</b>"])
def test_names_are_kept_as_written(ada: ApiClient, name: str) -> None:
    assert create(ada, name=name).json()["name"] == name


def test_accents_are_stored_in_one_form(ada: ApiClient) -> None:
    assert create(ada, name="Franc\u0327ais").json()["name"] == "Fran\u00e7ais"


def test_database_refuses_the_same_code_by_itself(ada: ApiClient) -> None:
    owner = User.objects.get()
    Course.objects.create(owner=owner, code="CSC 201", name="X")
    with pytest.raises(IntegrityError), transaction.atomic():
        Course.objects.create(owner=owner, code="csc-201", name="X")


def test_other_database_errors_are_not_called_duplicates(ada: ApiClient) -> None:
    error = IntegrityError("some other constraint")
    with patch.object(Course.objects, "create", side_effect=error), pytest.raises(IntegrityError):
        create(ada)


def test_visitors_are_refused(api: ApiClient) -> None:
    assert api.get(COURSES).status_code == 401
    assert create(api).status_code == 401


def test_creating_needs_a_csrf_token(ada: ApiClient) -> None:
    body = {"code": "CSC 201", "name": "Data Structures"}
    assert ada.post(COURSES, body, content_type="application/json").status_code == 403


def test_deleting_an_account_deletes_its_courses(ada: ApiClient) -> None:
    create(ada)
    User.objects.get().delete()
    assert not Course.objects.exists()
