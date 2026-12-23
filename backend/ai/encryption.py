"""Encrypt secrets that students trust us with, before they reach the database.

The first of ENCRYPTION_KEYS encrypts, and all of them decrypt. To replace a key, put the
new one in front, run `manage.py reencrypt`, then remove the old one.
"""

from cryptography.fernet import Fernet, MultiFernet
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured


def _fernet() -> MultiFernet:
    return MultiFernet([Fernet(key) for key in settings.ENCRYPTION_KEYS])


def check_keys() -> None:
    """Stop at startup, not when the first student saves something."""
    try:
        _fernet()
    except ValueError:
        # Without the cause, which could show part of a key.
        raise ImproperlyConfigured(
            "ENCRYPTION_KEYS must be keys made by Fernet.generate_key(), separated by commas"
        ) from None


def encrypt(secret: str) -> str:
    return _fernet().encrypt(secret.encode()).decode()


def decrypt(token: str) -> str:
    """Raise InvalidToken if none of the keys made this."""
    return _fernet().decrypt(token.encode()).decode()


def reencrypt(token: str) -> str:
    return _fernet().rotate(token.encode()).decode()
