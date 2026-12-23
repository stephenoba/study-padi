import os
import re
import subprocess
import sys
from typing import Any
from unittest.mock import patch

import pytest
from django.conf import settings
from django.core.management import call_command
from django.db import OperationalError
from django.test import Client

from accounts.models import User
from config.api import api

PRODUCTION = {
    "DEBUG": "false",
    "SECRET_KEY": "k3" * 40 + "abcdefghijkl",
    "ENCRYPTION_KEYS": "bm90LWEtcmVhbC1rZXktb25seS1mb3ItdGVzdHMhISE=",
    "ALLOWED_HOSTS": "api.example.com",
    "DATABASE_URL": "postgres://u:p@db.example.com/study_padi",
    "FRONTEND_URL": "https://example.com",
    "SMTP_HOST": "smtp.example.com",
    "DEFAULT_FROM_EMAIL": "study_padi <noreply@example.com>",
}


def manage(*args: str, **env: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "manage.py", *args],
        cwd=settings.BASE_DIR,
        env={"PATH": os.environ["PATH"], "DJANGO_SETTINGS_MODULE": "config.settings", **env},
        capture_output=True,
        text=True,
        check=False,
    )


def test_production_settings_pass_the_deploy_check() -> None:
    # W005 and W021 are about HSTS subdomains and preloading, a choice for the real domain.
    result = manage("check", "--deploy", "--fail-level", "WARNING", **PRODUCTION)
    problems = {
        line.split(")")[0] for line in result.stderr.splitlines() if line.startswith("?: (")
    }
    assert problems <= {"?: (security.W005", "?: (security.W021"}, result.stderr
    assert "Traceback" not in result.stderr


@pytest.mark.parametrize("missing", [name for name in PRODUCTION if name != "DEBUG"])
def test_production_refuses_to_start_without(missing: str) -> None:
    result = manage("check", **{**PRODUCTION, missing: ""})
    assert result.returncode != 0
    assert f"{missing} must be set when DEBUG is off" in result.stderr


def test_production_refuses_a_malformed_encryption_key_without_showing_it() -> None:
    result = manage("check", **{**PRODUCTION, "ENCRYPTION_KEYS": "not-a-fernet-key"})
    assert result.returncode != 0
    assert "ENCRYPTION_KEYS must be" in result.stderr
    assert "not-a-fernet-key" not in result.stderr


def test_production_refuses_the_public_encryption_key() -> None:
    keys = f"{PRODUCTION['ENCRYPTION_KEYS']},{settings.LOCAL_ENCRYPTION_KEY}"
    result = manage("check", **{**PRODUCTION, "ENCRYPTION_KEYS": keys})
    assert result.returncode != 0
    assert "which is public" in result.stderr


def in_production(code: str, **env: str) -> str:
    """Run code with production settings and return what it prints."""
    setup = "from django.test import Client; c = Client(SERVER_NAME='api.example.com'); "
    result = manage("shell", "--no-imports", "-c", setup + code, **PRODUCTION, **env)
    assert result.returncode == 0, result.stderr
    return result.stdout.strip()


def test_api_docs_need_staff_in_production() -> None:
    code = "print([c.get(f'/api/{p}', secure=True).status_code for p in ('docs', 'openapi.json')])"
    assert in_production(code) == "[302, 302]"


def test_forwarded_https_is_trusted_only_behind_a_proxy() -> None:
    code = "print(c.get('/api/auth/csrf', headers={'X-Forwarded-Proto': 'https'}).status_code)"
    assert in_production(code) == "301"
    assert in_production(code, NUM_PROXIES="1") == "200"


def test_values_starting_with_a_dollar_sign_survive() -> None:
    code = (
        "from django.conf import settings as s; print(s.MAILERS['default']['OPTIONS']['password'])"
    )
    assert in_production(code, SMTP_PASSWORD="$ecret") == "$ecret"


def test_env_example_lists_every_setting() -> None:
    source = (settings.BASE_DIR / "config/settings.py").read_text()
    example = (settings.BASE_DIR / ".env.example").read_text()
    read = set(re.findall(r'(?:required|text|env\.\w+)\(\s*"([A-Z_]+)"', source))
    listed = set(re.findall(r"^(?:# )?([A-Z_]+)=", example, re.MULTILINE))
    assert "SMTP_PORT" in read
    assert read == listed


def test_migrations_match_models() -> None:
    call_command("makemigrations", check=True, dry_run=True, verbosity=0)


def test_health(client: Client) -> None:
    assert client.get("/api/health").json() == {"status": "ok"}


def test_health_works_by_ip_address_without_https(client: Client, settings: Any) -> None:
    settings.SECURE_SSL_REDIRECT = True
    assert client.get("/api/health", headers={"Host": "10.0.0.5"}).status_code == 200


def test_health_reports_database_failure(client: Client) -> None:
    with patch("config.health.connection.cursor", side_effect=OperationalError):
        assert client.get("/api/health").status_code == 503


def test_only_known_endpoints_are_public() -> None:
    """A new endpoint needs sign-in unless it is added here on purpose."""
    schema: Any = api.get_openapi_schema()
    public = {
        path
        for path, methods in schema["paths"].items()
        for operation in methods.values()
        if {"SessionAuth": []} not in operation.get("security", [])
    }
    assert public == {
        "/api/auth/csrf",
        "/api/auth/signup",
        "/api/auth/login",
        "/api/auth/password-reset",
        "/api/auth/password-reset/confirm",
    }


def test_admin_can_create_a_user(client: Client) -> None:
    client.force_login(User.objects.create_superuser("admin@example.com", "x"))
    assert client.get("/admin/accounts/user/").status_code == 200
    response = client.post(
        "/admin/accounts/user/add/",
        {
            "email": "New@Example.com",
            "usable_password": "true",
            "password1": "a-brand-new-secret",
            "password2": "a-brand-new-secret",
        },
    )
    assert response.status_code == 302, response.context["errors"]
    assert User.objects.filter(email="new@example.com").exists()
