import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from io import StringIO
from typing import Any
from urllib.parse import parse_qs, urlparse

import pytest
from django.core import mail
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.db import IntegrityError, connection, transaction
from django.test import Client
from django.test.utils import CaptureQueriesContext

from accounts.models import User
from accounts.security import IPRateLimit
from config.mail import ReadableConsoleBackend
from tests.conftest import PASSWORD, ApiClient

CREDENTIALS = {"email": "ada@example.com", "password": PASSWORD}


def reset_link(api: ApiClient) -> dict[str, str]:
    assert api.send("password-reset", {"email": "ada@example.com"}).status_code == 202
    match = re.search(r"http\S+", str(mail.outbox[-1].body))
    assert match
    return {key: value[0] for key, value in parse_qs(urlparse(match[0]).fragment).items()}


# Sign up


def test_signup_creates_account_and_signs_in(api: ApiClient) -> None:
    response = api.send("signup", {"email": " Ada@Example.com ", "password": PASSWORD})
    assert response.status_code == 201
    assert response.json() == {"id": User.objects.get().pk, "email": "ada@example.com"}
    assert api.get("/api/auth/me").json()["email"] == "ada@example.com"


def test_signup_rejects_existing_email_in_any_case(api: ApiClient, user: User) -> None:
    response = api.send("signup", {"email": "ADA@example.com", "password": PASSWORD})
    assert response.status_code == 409
    assert User.objects.count() == 1


@pytest.mark.parametrize("password", ["short", "password123", "8472910563", "ada@example.com"])
def test_signup_rejects_weak_password(api: ApiClient, password: str) -> None:
    response = api.send("signup", {"email": "ada@example.com", "password": password})
    assert response.status_code == 400
    assert not User.objects.exists()


@pytest.mark.parametrize(
    "email", ["", "ada", "a@b", "ada\x00@example.com", "a" * 250 + "@example.com"]
)
def test_signup_rejects_invalid_email(api: ApiClient, email: str) -> None:
    assert api.send("signup", {"email": email, "password": PASSWORD}).status_code == 422


@pytest.mark.parametrize(
    "email",
    [
        "ada@" + ("\ufb03" * 20 + ".") * 5 + "com",  # 112 characters that become 312
        "ada@b\u00fccher.de",
        "ada@J\u030cx.com",  # normalizes differently the second time
        "ada@\u1c89x.com",  # Python and Postgres disagree on its lowercase
        "\u0130da@example.com",
    ],
)
@pytest.mark.parametrize("path", ["signup", "login", "password-reset"])
def test_international_emails_are_refused(api: ApiClient, path: str, email: str) -> None:
    assert api.send(path, {"email": email, "password": PASSWORD}).status_code == 422
    assert not User.objects.exists()


@pytest.mark.parametrize(
    ("typed", "stored"),
    [
        ("Ada@XN--Bcher-kva.de", "ada@xn--bcher-kva.de"),
        ("\uff21da@example.com", "ada@example.com"),
        ("ada+padi@example.com", "ada+padi@example.com"),
    ],
)
def test_email_works_everywhere_as_typed(api: ApiClient, typed: str, stored: str) -> None:
    body = {"email": typed, "password": PASSWORD}
    assert api.send("signup", body).json()["email"] == stored
    assert api.send("login", body).status_code == 200
    api.send("password-reset", {"email": typed})
    assert mail.outbox[-1].to == [stored]


def test_international_email_is_refused_by_the_model() -> None:
    """This is the check that the admin site and createsuperuser go through."""
    with pytest.raises(ValidationError, match="plain letters"):
        User(email="ada@b\u00fccher.de", password="x").full_clean()


def test_database_refuses_mixed_case_email(user: User) -> None:
    with pytest.raises(IntegrityError), transaction.atomic():
        User.objects.filter(pk=user.pk).update(email="Ada@example.com")


# Sign in and out


def test_login_ignores_email_case(api: ApiClient, user: User) -> None:
    assert api.send("login", {**CREDENTIALS, "email": "ADA@Example.com"}).status_code == 200
    assert api.get("/api/auth/me").json() == {"id": user.pk, "email": user.email}


def test_login_failures_look_the_same(api: ApiClient, user: User) -> None:
    User.objects.create_user("off@example.com", PASSWORD, is_active=False)
    responses = [
        api.send("login", {"email": "ada@example.com", "password": "wrong"}),
        api.send("login", {"email": "nobody@example.com", "password": PASSWORD}),
        api.send("login", {"email": "off@example.com", "password": PASSWORD}),
    ]
    assert {(r.status_code, r.content) for r in responses} == {
        (401, b'{"detail": "Wrong email or password."}')
    }


def test_login_replaces_a_planted_session_id(api: ApiClient, user: User) -> None:
    planted = api.session.session_key  # creates an anonymous session and its cookie
    assert api.cookies["sessionid"].value == planted
    assert api.send("login", CREDENTIALS).status_code == 200
    assert api.cookies["sessionid"].value != planted


def test_logout_ends_the_session(api: ApiClient, user: User) -> None:
    api.send("login", CREDENTIALS)
    stolen = api.cookies["sessionid"].value
    assert api.send("logout").status_code == 204
    assert api.get("/api/auth/me").status_code == 401
    assert Client(headers={"cookie": f"sessionid={stolen}"}).get("/api/auth/me").status_code == 401


def test_me_requires_sign_in(api: ApiClient) -> None:
    assert api.get("/api/auth/me").status_code == 401


# CSRF


@pytest.mark.parametrize(
    "path", ["signup", "login", "logout", "password-reset", "password-reset/confirm"]
)
def test_every_post_needs_a_csrf_token(api: ApiClient, user: User, path: str) -> None:
    api.send("login", CREDENTIALS)
    response = api.post(f"/api/auth/{path}", CREDENTIALS, content_type="application/json")
    assert response.status_code == 403


def test_other_origins_are_refused(api: ApiClient, user: User) -> None:
    assert api.send("login", CREDENTIALS, Origin="https://evil.example").status_code == 403
    assert api.send("login", CREDENTIALS, Origin="http://localhost:5173").status_code == 200


# Password reset


def test_reset_sets_password_and_signs_out_everywhere(api: ApiClient, user: User) -> None:
    other_device = ApiClient()
    other_device.send("login", CREDENTIALS)
    link = reset_link(api)

    response = api.send("password-reset/confirm", {**link, "password": "a-brand-new-secret"})
    assert response.status_code == 204
    assert other_device.get("/api/auth/me").status_code == 401
    assert api.send("login", CREDENTIALS).status_code == 401
    assert api.send("login", {**CREDENTIALS, "password": "a-brand-new-secret"}).status_code == 200


def test_reset_link_works_once(api: ApiClient, user: User) -> None:
    link = reset_link(api)
    assert (
        api.send("password-reset/confirm", {**link, "password": "first-new-secret"}).status_code
        == 204
    )
    assert (
        api.send("password-reset/confirm", {**link, "password": "other-new-secret"}).status_code
        == 400
    )


def test_reset_link_expires(api: ApiClient, user: User, settings: Any) -> None:
    link = reset_link(api)
    settings.PASSWORD_RESET_TIMEOUT = -1
    assert (
        api.send("password-reset/confirm", {**link, "password": "first-new-secret"}).status_code
        == 400
    )


def test_weak_password_does_not_use_up_the_link(api: ApiClient, user: User) -> None:
    link = reset_link(api)
    assert api.send("password-reset/confirm", {**link, "password": "short"}).status_code == 400
    assert (
        api.send("password-reset/confirm", {**link, "password": "first-new-secret"}).status_code
        == 204
    )


@pytest.mark.parametrize(
    "uid", ["", "!!!", "abc", "OTk5OTk5", "OTk5OTk5OTk5OTk5OTk5OTk5OTk5OTk5", "é"]
)
def test_reset_rejects_bad_uid(api: ApiClient, uid: str) -> None:
    data = {"uid": uid, "token": "x-y", "password": "first-new-secret"}
    assert api.send("password-reset/confirm", data).status_code == 400


def test_reset_does_not_reveal_accounts(api: ApiClient, user: User) -> None:
    known = api.send("password-reset", {"email": "ada@example.com"})
    unknown = api.send("password-reset", {"email": "nobody@example.com"})
    assert (known.status_code, known.content) == (unknown.status_code, unknown.content)
    assert [message.to for message in mail.outbox] == [["ada@example.com"]]


def test_mail_failure_is_logged_not_shown(
    api: ApiClient, user: User, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def fail(*args: object, **kwargs: object) -> None:
        raise ConnectionRefusedError

    monkeypatch.setattr("accounts.emails.EmailMessage.send", fail)
    assert api.send("password-reset", {"email": "ada@example.com"}).status_code == 202
    assert "Could not send email" in caplog.text


def test_inactive_account_cannot_reset(api: ApiClient, user: User) -> None:
    link = reset_link(api)
    User.objects.update(is_active=False)
    api.send("password-reset", {"email": "ada@example.com"})
    assert len(mail.outbox) == 1  # only the one sent while active
    data = {**link, "password": "first-new-secret"}
    assert api.send("password-reset/confirm", data).status_code == 400


def test_reset_locks_the_account_row(api: ApiClient, user: User) -> None:
    """The lock is what stops parallel requests from both using one link."""
    link = reset_link(api)
    with CaptureQueriesContext(connection) as queries:
        api.send("password-reset/confirm", {**link, "password": "first-new-secret"})
    assert any("accounts_user" in q["sql"] and "FOR UPDATE" in q["sql"] for q in queries)


def test_reset_does_not_wait_for_the_mail_server(
    api: ApiClient, user: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Waiting would make requests for real accounts slower, and so reveal them."""
    server_replies, sent = threading.Event(), threading.Event()

    def slow_send(*args: object, **kwargs: object) -> None:
        if server_replies.wait(timeout=5):
            sent.set()

    monkeypatch.setattr("accounts.emails.Thread", threading.Thread)
    monkeypatch.setattr("accounts.emails.EmailMessage.send", slow_send)
    assert api.send("password-reset", {"email": "ada@example.com"}).status_code == 202
    assert not sent.is_set()
    server_replies.set()
    assert sent.wait(timeout=5)


def test_console_email_shows_a_usable_link(user: User) -> None:
    stream = StringIO()
    backend = ReadableConsoleBackend(alias="default", stream=stream)
    link = "http://localhost:5173/reset-password?uid=Mg&token=" + "a" * 80
    backend.send_messages([mail.EmailMessage(subject="Hi", body=link, to=["ada@example.com"])])
    assert link in stream.getvalue()


# Rate limits


@pytest.mark.parametrize("email", ["ada@example.com", "nobody@example.com"])
def test_login_is_limited_per_email_even_across_addresses(
    api: ApiClient, user: User, email: str
) -> None:
    def attempt(number: int, address: str, password: str = "wrong") -> int:
        api.defaults["REMOTE_ADDR"] = f"10.0.0.{number}"
        return int(api.send("login", {"email": address, "password": password}).status_code)

    assert [attempt(n, email) for n in range(10)] == [401] * 10
    assert attempt(11, f" {email.upper()}", PASSWORD) == 429
    assert attempt(12, "someone-else@example.com") == 401


def test_login_is_limited_per_address_and_ignores_faked_header(api: ApiClient) -> None:
    codes = [
        api.send(
            "login",
            {"email": f"user{n}@example.com", "password": "wrong"},
            **{"X-Forwarded-For": f"1.2.3.{n}"},
        ).status_code
        for n in range(61)
    ]
    assert codes == [401] * 60 + [429]


@pytest.mark.parametrize("path", ["signup", "password-reset", "password-reset/confirm"])
def test_other_public_posts_are_limited_per_address(api: ApiClient, path: str) -> None:
    def attempt(number: int) -> int:
        data = {"email": f"user{number}@example.com", "password": "short", "uid": "x", "token": "x"}
        return int(api.send(path, data).status_code)

    assert 429 not in [attempt(n) for n in range(60)]
    assert attempt(60) == 429


def test_admin_login_shares_the_api_limit(api: ApiClient) -> None:
    User.objects.create_superuser("ada@example.com", PASSWORD)
    for _ in range(5):
        api.send("login", {**CREDENTIALS, "password": "wrong"})
    admin = Client()
    form = {"username": "Ada@example.com", "password": "wrong"}
    assert [admin.post("/admin/login/", form).status_code for _ in range(5)] == [200] * 5
    assert admin.post("/admin/login/", {**form, "password": PASSWORD}).status_code == 429
    assert api.send("login", CREDENTIALS).status_code == 429
    assert admin.get("/admin/login/").status_code == 200


@pytest.mark.parametrize("path", ["/admin/login/", "/api/auth/login"])
def test_lookalike_spellings_share_one_limit(api: ApiClient, path: str) -> None:
    User.objects.create_superuser("ada@example.com", PASSWORD)
    spellings = [
        "\uff41da@example.com",
        "a\uff44a@example.com",
        "ad\uff21@example.com",
        " ADA@example.com",
    ]

    def attempt(number: int, password: str) -> int:
        email = spellings[number % len(spellings)]
        if path == "/api/auth/login":
            return int(api.send("login", {"email": email, "password": password}).status_code)
        return Client().post(path, {"username": email, "password": password}).status_code

    assert 429 not in [attempt(n, "wrong") for n in range(10)]
    assert [attempt(n, PASSWORD) for n in range(4)] == [429] * 4


def test_admin_login_is_limited_per_address() -> None:
    admin = Client()
    codes = [
        admin.post("/admin/login/", {"username": f"u{n}@example.com", "password": "x"}).status_code
        for n in range(61)
    ]
    assert codes == [200] * 60 + [429]


@pytest.mark.parametrize("path", ["login", "password-reset"])
@pytest.mark.parametrize(
    "body",
    [
        r'{"email": "\ud800@example.com", "password": "x"}',
        "[" * 200_000,
        "[]",
        "null",
        '{"email": 1}',
        "\x00",
        "",
    ],
    ids=["surrogate", "deep", "list", "null", "number", "nul", "empty"],
)
def test_malformed_bodies_are_rejected(api: ApiClient, path: str, body: str) -> None:
    assert api.send_raw(path, body).status_code in {400, 422}


def test_broken_characters_in_password_are_rejected(api: ApiClient, user: User) -> None:
    body = r'{"email": "ada@example.com", "password": "\ud800"}'
    assert api.send_raw("login", body).status_code in {400, 422}


@pytest.mark.django_db(transaction=True)
def test_limit_is_exact_for_parallel_requests() -> None:
    limit = IPRateLimit("parallel", "10/m")

    def attempt(_: int) -> bool:
        try:
            return limit.allow("same-key")
        finally:
            connection.close()

    with ThreadPoolExecutor(max_workers=8) as pool:
        assert sum(pool.map(attempt, range(40))) == 10


def test_flooding_with_other_emails_does_not_lift_a_limit(api: ApiClient, user: User) -> None:
    for _ in range(10):
        api.send("login", {**CREDENTIALS, "password": "wrong"})
    for n in range(400):  # Django's default is to start evicting at 300 entries
        cache.set(f"zzz-{n}", 1)
    assert api.send("login", CREDENTIALS).status_code == 429


def test_reset_emails_are_limited(api: ApiClient, user: User) -> None:
    codes = [api.send("password-reset", {"email": "ada@example.com"}).status_code for _ in range(6)]
    assert codes == [202] * 5 + [429]
    assert len(mail.outbox) == 5


def test_limit_lifts_after_the_window(
    api: ApiClient, user: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    for _ in range(10):
        api.send("login", {**CREDENTIALS, "password": "wrong"})
    assert api.send("login", CREDENTIALS).status_code == 429

    later = time.time() + 15 * 60 + 1
    monkeypatch.setattr("accounts.security.time.time", lambda: later)
    assert api.send("login", CREDENTIALS).status_code == 200
