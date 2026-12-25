import json
import logging
import threading
import time
from collections.abc import Callable
from io import StringIO
from typing import Any

import httpx
import pytest
from cryptography.fernet import Fernet, InvalidToken
from django.contrib import admin
from django.core.management import CommandError, call_command
from django.db import IntegrityError, connection, transaction

from accounts.models import User
from ai.encryption import encrypt
from ai.models import AISettings
from ai.openai import OpenAIUnavailable, check_key
from tests.conftest import PASSWORD, ApiClient

SETTINGS = "/api/ai-settings"
KEY = "sk-proj-abcDEF_123-4567890"
NOTHING = {
    "provider": "ollama",
    "openai_model": "gpt-6-luna",
    "ollama_model": "gemma4:e4b",
    "has_openai_key": False,
}
WITH_KEY = {**NOTHING, "has_openai_key": True}
WITH_GPT = {**WITH_KEY, "provider": "openai"}


def sign_in(email: str) -> ApiClient:
    User.objects.create_user(email, PASSWORD)
    client = ApiClient()
    assert client.send("login", {"email": email, "password": PASSWORD}).status_code == 200
    return client


@pytest.fixture
def ada() -> ApiClient:
    return sign_in("ada@example.com")


@pytest.fixture(autouse=True)
def openai(monkeypatch: pytest.MonkeyPatch) -> list[Any]:
    """Stand in for OpenAI's server, below httpx, so its logging and errors are the real ones.

    Put a status or an error in `openai[0]`. Requests are added after it.
    """
    state: list[Any] = [200]

    def answer(self: httpx.HTTPTransport, request: httpx.Request) -> httpx.Response:
        state.append(request)
        if isinstance(state[0], Exception):
            raise state[0]
        return httpx.Response(state[0], json={"data": []})

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", answer)
    return state


def change(client: ApiClient, method: str, path: str, data: Any = None, **headers: str) -> Any:
    token = client.get("/api/auth/csrf").json()["csrf_token"]
    return client.generic(
        method,
        f"{SETTINGS}/{path}",
        data if isinstance(data, str) else json.dumps(data or {}),
        content_type="application/json",
        headers={"X-CSRFToken": token, **headers},
    )


def save_key(client: ApiClient, key: Any = KEY, **headers: str) -> Any:
    return change(client, "PUT", "openai-key", {"key": key}, **headers)


def choose(client: ApiClient, model: str) -> Any:
    return change(client, "PUT", "model", {"model": model})


def test_it_starts_with_the_local_model_and_no_key(ada: ApiClient) -> None:
    assert ada.get(SETTINGS).json() == NOTHING
    assert not AISettings.objects.exists()  # looking stores nothing


def test_a_key_is_checked_stored_encrypted_and_never_returned(
    ada: ApiClient, openai: list[Any]
) -> None:
    response = save_key(ada, f"  {KEY}\n")
    assert response.status_code == 200
    assert response.json() == WITH_KEY
    [request] = openai[1:]
    assert str(request.url) == "https://api.openai.com/v1/models"
    assert request.headers["Authorization"] == f"Bearer {KEY}"
    assert set(request.extensions["timeout"].values()) == {10}
    row = AISettings.objects.get()
    assert KEY not in row.encrypted_openai_key
    assert row.openai_key() == KEY
    assert KEY[-6:] not in response.content.decode() + ada.get(SETTINGS).content.decode()


@pytest.mark.parametrize(
    "key",
    [
        "",
        "sk-",
        "pk-" + "a" * 30,
        "sk-abc def ghi jkl mno pqr",
        "sk-" + "a" * 498,
        "sk-aaaaaaaaaaaaaaaaaaaaaa\nX: y",
    ],
)
def test_what_is_not_a_key_is_refused_without_repeating_it(
    ada: ApiClient, openai: list[Any], key: str
) -> None:
    response = save_key(ada, key)
    assert response.status_code == 422
    [error] = response.json()["detail"]
    assert error["loc"][-1] == "key"
    assert "start with sk-" in error["msg"]
    assert len(key) < 10 or key not in response.content.decode()
    assert len(openai) == 1  # never sent to OpenAI


@pytest.mark.parametrize("body", ['{"key": ["sk-secret-in-a-list"]}', '{"key": "sk-secret-broken'])
def test_a_broken_request_is_refused_without_repeating_the_key(ada: ApiClient, body: str) -> None:
    response = change(ada, "PUT", "openai-key", body)
    assert response.status_code in {400, 422}
    assert "secret" not in response.content.decode()


@pytest.mark.parametrize(
    ("answer", "status", "message"),
    [
        (401, 400, "doesn't accept this key"),
        (403, 400, "region"),
        (429, 400, "spending limit"),
        (500, 503, "wasn't saved"),
        (302, 503, "wasn't saved"),
        (httpx.ConnectError("no network"), 503, "wasn't saved"),
        (httpx.ReadTimeout("slow"), 503, "wasn't saved"),
    ],
)
def test_a_key_that_fails_the_check_leaves_the_old_one(
    ada: ApiClient, openai: list[Any], answer: Any, status: int, message: str
) -> None:
    save_key(ada)
    openai[0] = answer
    response = save_key(ada, "sk-another-key-1234567890")
    assert response.status_code == status
    assert message in response.json()["detail"]
    assert AISettings.objects.get().openai_key() == KEY


def test_the_key_is_not_logged(
    ada: ApiClient, openai: list[Any], caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    for answer in (200, 401, httpx.ConnectError("x")):
        openai[0] = answer
        save_key(ada)
    save_key(ada, KEY + " no")
    assert "api.openai.com" in caplog.text  # httpx's own log is included
    assert KEY[:12] not in caplog.text
    assert KEY[-6:] not in caplog.text


def test_errors_do_not_carry_the_request_which_holds_the_key(openai: list[Any]) -> None:
    openai[0] = httpx.ConnectError("no network")
    with pytest.raises(OpenAIUnavailable) as caught:
        check_key(KEY)
    assert caught.value.__cause__ is None
    assert caught.value.__suppress_context__


def test_openai_can_be_chosen_only_with_a_key(ada: ApiClient) -> None:
    response = choose(ada, "gpt-6-luna")
    assert response.status_code == 409
    assert response.json() == {"detail": "Add your OpenAI API key first."}
    save_key(ada)
    assert choose(ada, "gpt-6-luna").json() == WITH_GPT
    save_key(ada, "sk-another-key-1234567890")  # replacing it keeps the choice
    assert ada.get(SETTINGS).json()["provider"] == "openai"
    assert choose(ada, "gemma4:e4b").json() == WITH_KEY


@pytest.mark.parametrize(
    "model", ["", "openai", "gpt-6", "gemma4", "gemma4:e4b ", None, ["gemma4:e4b"]]
)
def test_only_known_models_can_be_chosen(ada: ApiClient, model: Any) -> None:
    assert change(ada, "PUT", "model", {"model": model}).status_code == 422
    assert not AISettings.objects.exists()


def test_each_provider_remembers_its_model(ada: ApiClient) -> None:
    save_key(ada)
    assert choose(ada, "gemma4:e2b").json() == {**WITH_KEY, "ollama_model": "gemma4:e2b"}
    both = {**WITH_KEY, "openai_model": "gpt-6.1-terra", "ollama_model": "gemma4:e2b"}
    assert choose(ada, "gpt-6.1-terra").json() == {**both, "provider": "openai"}
    assert ada.get(SETTINGS).json() == {**both, "provider": "openai"}
    without_key = {**both, "has_openai_key": False}
    assert change(ada, "DELETE", "openai-key").json() == without_key
    assert choose(ada, "gpt-6-luna").status_code == 409
    assert ada.get(SETTINGS).json() == without_key  # a refused choice changes nothing


def test_deleting_the_key_goes_back_to_the_local_model(ada: ApiClient) -> None:
    save_key(ada)
    choose(ada, "gpt-6-luna")
    assert change(ada, "DELETE", "openai-key").json() == NOTHING
    assert AISettings.objects.get().encrypted_openai_key == ""
    assert change(ada, "DELETE", "openai-key").json() == NOTHING  # twice is fine


def test_database_refuses_openai_without_a_key(ada: ApiClient) -> None:
    with pytest.raises(IntegrityError), transaction.atomic():
        AISettings.objects.create(owner=User.objects.get(), provider="openai")


def run_during_a_change(run: Callable[[], Any], **changes: str) -> Any:
    """Run something that must wait for a change to finish, and return its result."""
    results: list[Any] = []

    def target() -> None:
        try:
            results.append(run())
        finally:
            connection.close()

    thread = threading.Thread(target=target)
    with transaction.atomic():
        AISettings.objects.update(**changes)
        thread.start()
        deadline = time.monotonic() + 10
        waiting = "SELECT count(*) FROM pg_locks WHERE NOT granted"
        with connection.cursor() as cursor:
            while cursor.execute(waiting) and cursor.fetchone() == (0,):
                assert time.monotonic() < deadline, "It didn't wait"
                time.sleep(0.01)
    thread.join()
    return results[0]


@pytest.mark.django_db(transaction=True)
def test_choosing_openai_while_the_key_is_deleted_is_refused(ada: ApiClient) -> None:
    save_key(ada)
    response = run_during_a_change(lambda: choose(ada, "gpt-6-luna"), encrypted_openai_key="")
    assert response.status_code == 409
    assert ada.get(SETTINGS).json() == NOTHING


@pytest.mark.django_db(transaction=True)
def test_reencrypting_does_not_bring_back_a_replaced_key(ada: ApiClient) -> None:
    save_key(ada)
    newer = "sk-newer-key-1234567890"
    run_during_a_change(
        lambda: call_command("reencrypt", stdout=StringIO()), encrypted_openai_key=encrypt(newer)
    )
    assert AISettings.objects.get().openai_key() == newer


def during_the_check(monkeypatch: pytest.MonkeyPatch, happens: Callable[[], Any]) -> None:
    """Do something while OpenAI checks the next key."""

    def check(key: str) -> None:
        monkeypatch.setattr("ai.api.check_key", check_key)
        happens()

    monkeypatch.setattr("ai.api.check_key", check)


@pytest.mark.parametrize("had_a_key", [True, False])
def test_a_key_deleted_while_another_is_checked_stays_deleted(
    ada: ApiClient, monkeypatch: pytest.MonkeyPatch, had_a_key: bool
) -> None:
    if had_a_key:
        save_key(ada)
    during_the_check(monkeypatch, lambda: change(ada, "DELETE", "openai-key"))
    response = save_key(ada, "sk-slow-key-1234567890")
    assert response.status_code == 409
    assert "wasn't saved" in response.json()["detail"]
    assert ada.get(SETTINGS).json() == NOTHING


def test_the_key_sent_last_wins(ada: ApiClient, monkeypatch: pytest.MonkeyPatch) -> None:
    newer = "sk-newer-key-1234567890"
    during_the_check(monkeypatch, lambda: save_key(ada, newer))
    assert save_key(ada, "sk-slow-key-1234567890").status_code == 409
    assert AISettings.objects.get().openai_key() == newer


def test_choosing_a_model_during_the_check_does_not_stop_it(
    ada: ApiClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    during_the_check(monkeypatch, lambda: choose(ada, "gemma4:e2b"))
    assert save_key(ada).json() == {**WITH_KEY, "ollama_model": "gemma4:e2b"}


def test_students_have_their_own_settings(ada: ApiClient) -> None:
    bob = sign_in("bob@example.com")
    save_key(ada)
    choose(ada, "gpt-6-luna")
    assert bob.get(SETTINGS).json() == NOTHING
    assert choose(bob, "gpt-6-luna").status_code == 409
    change(bob, "DELETE", "openai-key")
    assert ada.get(SETTINGS).json() == WITH_GPT


def test_a_page_drawn_for_someone_else_can_do_nothing(ada: ApiClient, openai: list[Any]) -> None:
    pk = User.objects.get().pk
    for wrong in (str(pk + 1), "", "x"):
        headers = {"X-User-Id": wrong}
        assert save_key(ada, **headers).status_code == 401
        assert ada.get(SETTINGS, headers=headers).status_code == 401
        assert ada.get("/api/courses", headers=headers).status_code == 401
    assert len(openai) == 1
    assert not AISettings.objects.exists()
    assert save_key(ada, **{"X-User-Id": str(pk)}).status_code == 200


@pytest.mark.parametrize(
    ("method", "path"), [("PUT", "openai-key"), ("PUT", "model"), ("DELETE", "openai-key")]
)
def test_changes_need_sign_in_and_a_csrf_token(ada: ApiClient, method: str, path: str) -> None:
    assert ada.generic(method, f"{SETTINGS}/{path}", "{}").status_code == 403
    assert change(ApiClient(), method, path).status_code == 401


def test_checking_keys_is_rate_limited(ada: ApiClient) -> None:
    assert [save_key(ada).status_code for _ in range(21)] == [200] * 20 + [429]


def test_deleting_an_account_deletes_its_key(ada: ApiClient) -> None:
    save_key(ada)
    User.objects.get().delete()
    assert not AISettings.objects.exists()


def test_the_admin_site_does_not_show_keys() -> None:
    assert not admin.site.is_registered(AISettings)


def test_encryption_keys_can_be_replaced(ada: ApiClient, settings: Any) -> None:
    save_key(ada)
    old, new = settings.ENCRYPTION_KEYS, Fernet.generate_key().decode()
    settings.ENCRYPTION_KEYS = [new, *old]
    out = StringIO()
    call_command("reencrypt", stdout=out)
    assert "Encrypted 1 again" in out.getvalue()
    settings.ENCRYPTION_KEYS = [new]
    assert AISettings.objects.get().openai_key() == KEY
    settings.ENCRYPTION_KEYS = old
    with pytest.raises(InvalidToken):
        AISettings.objects.get().openai_key()


def test_one_unreadable_key_does_not_stop_the_others(ada: ApiClient, settings: Any) -> None:
    save_key(ada)
    save_key(sign_in("bob@example.com"))
    lost = AISettings.objects.get(owner__email="ada@example.com")
    lost.encrypted_openai_key = Fernet(Fernet.generate_key()).encrypt(b"x").decode()
    lost.save()
    new = Fernet.generate_key().decode()
    settings.ENCRYPTION_KEYS = [new, *settings.ENCRYPTION_KEYS]
    out = StringIO()
    with pytest.raises(CommandError, match=rf"rows: \[{lost.pk}\]"):
        call_command("reencrypt", stdout=out)
    assert "can be removed" not in out.getvalue()
    settings.ENCRYPTION_KEYS = [new]
    assert AISettings.objects.get(owner__email="bob@example.com").openai_key() == KEY
