import json
from collections.abc import Callable
from typing import Any

import pytest
from django.core.cache import cache
from django.test import Client

from accounts import emails
from accounts.models import User

PASSWORD = "correct-horse-battery"


@pytest.fixture(autouse=True)
def _database(db: None) -> None:
    """Every test may use the database. Rate limits are stored there too."""
    cache.clear()


@pytest.fixture(autouse=True)
def _send_email_inline(monkeypatch: pytest.MonkeyPatch) -> None:
    class InlineThread:
        def __init__(self, target: Callable[..., None], args: tuple[Any, ...]) -> None:
            self.target, self.args = target, args

        def start(self) -> None:
            self.target(*self.args)

    monkeypatch.setattr(emails, "Thread", InlineThread)


@pytest.fixture
def user() -> User:
    return User.objects.create_user("ada@example.com", PASSWORD)


class ApiClient(Client):
    """A client that enforces CSRF, as a browser would meet it."""

    def __init__(self) -> None:
        super().__init__(enforce_csrf_checks=True)

    def send(self, path: str, data: dict[str, Any] | None = None, **headers: str) -> Any:
        return self.send_raw(path, json.dumps(data or {}), **headers)

    def send_raw(self, path: str, body: str, **headers: str) -> Any:
        token = self.get("/api/auth/csrf").json()["csrf_token"]
        return self.post(
            path if path.startswith("/") else f"/api/auth/{path}",
            body,
            content_type="application/json",
            headers={"X-CSRFToken": token, **headers},
        )


@pytest.fixture
def api() -> ApiClient:
    return ApiClient()
