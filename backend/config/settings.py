"""Settings come from the environment, with backend/.env as an optional local file.

DEBUG is off unless it is turned on. With it on, everything has a local default.
With it off, startup fails if a required value is missing.
"""

import os
from pathlib import Path
from typing import Any

import environ
from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent

env = environ.Env()
# Real environment variables win over the file.
environ.Env.read_env(BASE_DIR / ".env")

DEBUG = env.bool("DEBUG", default=False)


def text(name: str, default: str = "") -> str:
    """Read a string as it is. env.str() would treat a leading $ as a reference."""
    return os.environ.get(name, default)


def required(name: str, *, debug_default: str) -> str:
    """Read a value that has a local default but must be set outside DEBUG."""
    value = text(name)
    if value:
        return value
    if DEBUG:
        return debug_default
    raise ImproperlyConfigured(f"{name} must be set when DEBUG is off")


def as_list(value: str) -> list[str]:
    return [item.strip() for item in value.split(",") if item.strip()]


SECRET_KEY = required("SECRET_KEY", debug_default="insecure-local-development-key")
# These encrypt the API keys that students save. Losing them loses those keys.
LOCAL_ENCRYPTION_KEY = "aW5zZWN1cmUtbG9jYWwtZGV2ZWxvcG1lbnQta2V5ISE="
ENCRYPTION_KEYS = as_list(required("ENCRYPTION_KEYS", debug_default=LOCAL_ENCRYPTION_KEY))
if not DEBUG and LOCAL_ENCRYPTION_KEY in ENCRYPTION_KEYS:
    raise ImproperlyConfigured("ENCRYPTION_KEYS has the local key, which is public. Make your own")
ALLOWED_HOSTS = as_list(required("ALLOWED_HOSTS", debug_default="localhost,127.0.0.1"))

# Where the React app is served. Used for links in emails and as a trusted CSRF origin.
FRONTEND_URL = required("FRONTEND_URL", debug_default="http://localhost:5173").rstrip("/")
CSRF_TRUSTED_ORIGINS = [FRONTEND_URL]

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "ninja",
    "procrastinate.contrib.django",
    "accounts",
    "courses",
    "notes",
    "ai",
    "lessons",
]

MIDDLEWARE = [
    "config.health.HealthCheckMiddleware",
    "config.limits.RequestSizeMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

DATABASES = {
    "default": env.db_url_config(
        required(
            "DATABASE_URL",
            debug_default="postgres://study_padi:study_padi@localhost:5432/study_padi",
        )
    )
}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# Rate limits live here, so every process has to share it. The table is created by a
# migration. MAX_ENTRIES defaults to 300, which would let an attacker push out live
# limits by sending many different emails.
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.db.DatabaseCache",
        "LOCATION": "django_cache",
        "OPTIONS": {"MAX_ENTRIES": 100_000},
    }
}

# How many trusted proxies sit in front of the API. 0 ignores X-Forwarded-For, which a
# client can fake to dodge rate limits.
NINJA_NUM_PROXIES = env.int("NUM_PROXIES", default=0)

AUTH_USER_MODEL = "accounts.User"
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": f"django.contrib.auth.password_validation.{name}"}
    for name in (
        "UserAttributeSimilarityValidator",
        "MinimumLengthValidator",
        "CommonPasswordValidator",
        "NumericPasswordValidator",
    )
]
PASSWORD_RESET_TIMEOUT = 60 * 60  # one hour, in seconds

DEFAULT_FROM_EMAIL = required("DEFAULT_FROM_EMAIL", debug_default="study_padi <noreply@localhost>")
SMTP_HOST = required("SMTP_HOST", debug_default="console")
MAILERS: dict[str, dict[str, Any]] = {
    "default": {"BACKEND": "config.mail.ReadableConsoleBackend"}
    if SMTP_HOST == "console"
    else {
        "BACKEND": "django.core.mail.backends.smtp.EmailBackend",
        "OPTIONS": {
            "host": SMTP_HOST,
            "port": env.int("SMTP_PORT", default=587),
            "username": text("SMTP_USERNAME"),
            "password": text("SMTP_PASSWORD"),
            "use_tls": env.bool("SMTP_USE_TLS", default=True),
            "timeout": 10,
        },
    }
}

SESSION_COOKIE_SECURE = not DEBUG
CSRF_COOKIE_SECURE = not DEBUG
SECURE_SSL_REDIRECT = env.bool("SECURE_SSL_REDIRECT", default=not DEBUG)
# Start with an hour. Raise it once HTTPS is known to work on the real domain.
SECURE_HSTS_SECONDS = env.int("SECURE_HSTS_SECONDS", default=0 if DEBUG else 3600)
if NINJA_NUM_PROXIES:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_TZ = True

# Uploaded notes. They're private, so nothing serves this folder.
MEDIA_ROOT = Path(text("MEDIA_ROOT") or BASE_DIR / "media")
MAX_UPLOAD_MEGABYTES = 50
MAX_REQUEST_BYTES = (MAX_UPLOAD_MEGABYTES + 1) * 1024 * 1024  # with room for the form around it

# Embeddings always come from this local model, whichever model writes the lessons. After
# changing it, run `manage.py reembed`: notes can't be searched until that's done.
OLLAMA_URL = (text("OLLAMA_URL") or "http://localhost:11435").rstrip("/")
EMBEDDING_MODEL = text("EMBEDDING_MODEL") or "nomic-embed-text"

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": "INFO"},
}
