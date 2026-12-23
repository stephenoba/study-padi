"""Who may use an endpoint, and how often."""

import hashlib
import json
import threading
import time
from collections.abc import Callable
from functools import wraps
from typing import Any

from django.conf import settings
from django.core.cache import cache
from django.db import connection, transaction
from django.http import HttpRequest, HttpResponse
from ninja.security import APIKeyCookie
from ninja.security import SessionAuth as NinjaSessionAuth
from ninja.throttling import BaseThrottle, SimpleRateThrottle

from accounts.models import User, normalize_email


def current_user(request: HttpRequest) -> User:
    """Return the signed-in user, for endpoints that need one."""
    if not isinstance(request.user, User):
        raise TypeError("This endpoint is open to visitors, so it has no current user")
    return request.user


class SessionAuth(NinjaSessionAuth):
    """Need a signed-in user, and the one the page was drawn for if the request says.

    Someone else may have signed in from another window. Without this, what the first
    student sends from a page still open, such as an API key, would go to that account.
    """

    def authenticate(self, request: HttpRequest, key: str | None) -> Any:
        user = super().authenticate(request, key)
        drawn_for = request.headers.get("X-User-Id")
        if user is None or drawn_for not in (None, str(user.pk)):
            return None
        return user


class CsrfOnly(APIKeyCookie):
    """Let anyone in, as long as the request passes Django's CSRF check.

    Ninja only checks CSRF for cookie auth. Without this, another site could sign a
    visitor in to an attacker's account, and their notes would be uploaded there.
    """

    param_name = settings.CSRF_COOKIE_NAME

    def authenticate(self, request: HttpRequest, key: str | None) -> bool:
        return True  # The base class has already rejected a bad CSRF token.


csrf_only = CsrfOnly()


class RateLimit(BaseThrottle):
    """Allow `rate` requests per key in a sliding window, such as "10/15m".

    Ninja's own SimpleRateThrottle keeps request state on the shared instance, which
    isn't safe with threads, and parallel requests can get past its limit. This keeps
    only the last wait, per thread, and takes a database lock per key so the count is exact.
    """

    def __init__(self, scope: str, rate: str) -> None:
        self.scope = scope
        limit, seconds = SimpleRateThrottle(rate).parse_rate(rate)
        assert limit and seconds  # noqa: S101 - rates are constants in this codebase
        self.limit, self.seconds = limit, seconds
        self.refused = threading.local()

    def get_key(self, request: HttpRequest) -> str | None:
        raise NotImplementedError

    def allow_request(self, request: HttpRequest) -> bool:
        key = self.get_key(request)
        return key is None or self.allow(key)

    def wait(self) -> float | None:
        """Seconds until a try would work. Ninja asks right after a refusal, on its thread."""
        return getattr(self.refused, "wait", None)

    def allow(self, key: str) -> bool:
        # "replace" because JSON can hold broken characters that don't encode.
        digest = hashlib.sha256(f"{self.scope}:{key}".encode(errors="replace"))
        cache_key = f"ratelimit:{digest.hexdigest()}"
        lock_id = int.from_bytes(digest.digest()[:8], signed=True)
        with transaction.atomic():
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_advisory_xact_lock(%s)", [lock_id])
            now = time.time()
            recent = [t for t in cache.get(cache_key, []) if t > now - self.seconds]
            if len(recent) >= self.limit:
                self.refused.wait = recent[0] + self.seconds - now
                return False
            cache.set(cache_key, [*recent, now], self.seconds)
            return True


class IPRateLimit(RateLimit):
    """Limit by client address. Keep it generous: a whole school can share one."""

    def get_key(self, request: HttpRequest) -> str | None:
        return self.get_ident(request)


class UserRateLimit(RateLimit):
    """Limit by account, for endpoints that need sign-in."""

    def get_key(self, request: HttpRequest) -> str | None:
        return str(current_user(request).pk)


class EmailRateLimit(RateLimit):
    """Limit by the email in the JSON body, whether or not it has an account.

    The cost of this is that someone who knows an email can keep using up its attempts
    and lock the owner out of signing in. That is better than unlimited guessing.
    """

    def get_key(self, request: HttpRequest) -> str | None:
        try:
            email = json.loads(request.body)["email"]
        except (ValueError, KeyError, TypeError, RecursionError):
            return None  # Not a valid body, so the endpoint will reject it.
        return normalize_email(email) if isinstance(email, str) else None


login_ip_limit = IPRateLimit("login-ip", "60/5m")
login_email_limit = EmailRateLimit("login-email", "10/15m")


def limit_admin_login(view: Callable[..., HttpResponse]) -> Callable[..., HttpResponse]:
    """Hold the admin sign-in form to the same limits, and the same counts, as the API."""

    @wraps(view)
    def limited(request: HttpRequest, *args: Any, **kwargs: Any) -> HttpResponse:
        if request.method == "POST":
            email = normalize_email(request.POST.get("username", ""))
            if not (login_ip_limit.allow_request(request) and login_email_limit.allow(email)):
                return HttpResponse("Too many attempts. Try again later.", status=429)
        return view(request, *args, **kwargs)

    return limited
