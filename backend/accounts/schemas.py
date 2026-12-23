from typing import Annotated

from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from ninja import Schema
from pydantic import AfterValidator, Field

from accounts.models import normalize_email, validate_ascii

EMAIL_MAX_LENGTH = 254  # the size of the database column


def _valid_email(value: str) -> str:
    email = normalize_email(value)
    # Normalizing can make it longer, so the limit has to be checked again here.
    if len(email) > EMAIL_MAX_LENGTH:
        raise ValueError("Enter a valid email address.")
    try:
        validate_ascii(email)
        validate_email(email)
    except ValidationError as error:
        raise ValueError(error.messages[0]) from error
    return email


Email = Annotated[str, Field(max_length=EMAIL_MAX_LENGTH), AfterValidator(_valid_email)]
Password = Annotated[str, Field(min_length=1, max_length=128)]


class CredentialsIn(Schema):
    email: Email
    password: Password


class PasswordResetIn(Schema):
    email: Email


class PasswordResetConfirmIn(Schema):
    uid: Annotated[str, Field(max_length=64)]
    token: Annotated[str, Field(max_length=128)]
    password: Password


class UserOut(Schema):
    id: int
    email: str


class CsrfOut(Schema):
    csrf_token: str


class MessageOut(Schema):
    detail: str
