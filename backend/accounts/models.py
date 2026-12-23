import unicodedata
from typing import Any, ClassVar

from django.contrib.auth.models import AbstractBaseUser, BaseUserManager, PermissionsMixin
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models.functions import Lower
from django.utils import timezone


def normalize_email(email: str) -> str:
    """Return the one form an email is stored, looked up and rate limited under.

    NFKC turns lookalikes such as full-width letters into plain ones. Django's sign-in
    form does the same, so without it each spelling would get its own rate limit.
    """
    return unicodedata.normalize("NFKC", email).strip().lower()


def validate_ascii(email: str) -> None:
    """Refuse international characters. Such domains still work in their xn-- form.

    Python, Postgres and Django disagree on how some of them are normalized, which has
    caused crashes and lost password resets.
    """
    if not email.isascii():
        raise ValidationError("Use only plain letters, digits and symbols in the email address.")


class UserManager(BaseUserManager["User"]):
    def create_user(self, email: str, password: str | None = None, **fields: Any) -> "User":
        if not email:
            raise ValueError("An email is required")
        user = self.model(email=normalize_email(email), **fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_superuser(self, email: str, password: str | None = None, **fields: Any) -> "User":
        return self.create_user(
            email, password, **{**fields, "is_staff": True, "is_superuser": True}
        )

    def get_by_natural_key(self, username: str | None) -> "User":
        return self.get(email=normalize_email(username or ""))


class User(AbstractBaseUser, PermissionsMixin):
    """A person who signs in with their email. Emails are always stored in lowercase."""

    email = models.EmailField(
        unique=True,
        validators=[validate_ascii],
        error_messages={"unique": "An account with this email already exists."},
    )
    is_active = models.BooleanField(default=True)
    is_staff = models.BooleanField(default=False, help_text="Can sign in to the admin site.")
    date_joined = models.DateTimeField(default=timezone.now, editable=False)

    objects: ClassVar[UserManager] = UserManager()

    USERNAME_FIELD = "email"
    EMAIL_FIELD = "email"
    REQUIRED_FIELDS: ClassVar[list[str]] = []

    class Meta:
        constraints: ClassVar[list[models.BaseConstraint]] = [
            # Together with unique=True this makes emails unique regardless of case,
            # including for writes that skip the manager.
            models.CheckConstraint(
                condition=models.Q(email=Lower("email")), name="user_email_is_lowercase"
            ),
        ]

    def __str__(self) -> str:
        return self.email

    def clean(self) -> None:
        super().clean()
        self.email = normalize_email(self.email)
