from django.contrib.auth import authenticate, login, logout
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.tokens import default_token_generator
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.http import HttpRequest
from django.middleware.csrf import get_token
from django.utils.http import urlsafe_base64_decode
from ninja import Router, Status
from ninja.errors import HttpError

from accounts.emails import send_password_reset
from accounts.models import User
from accounts.schemas import (
    CredentialsIn,
    CsrfOut,
    MessageOut,
    PasswordResetConfirmIn,
    PasswordResetIn,
    UserOut,
)
from accounts.security import (
    EmailRateLimit,
    IPRateLimit,
    csrf_only,
    login_email_limit,
    login_ip_limit,
)

router = Router(tags=["auth"])


def _check_password(password: str, user: User) -> None:
    try:
        validate_password(password, user)
    except ValidationError as error:
        raise HttpError(400, " ".join(error.messages)) from error


@router.get("/csrf", auth=None, response=CsrfOut)
def csrf(request: HttpRequest) -> dict[str, str]:
    """Set the CSRF cookie and return its token.

    Send the token as X-CSRFToken on every POST, PUT, PATCH and DELETE. Signing in
    changes it, so fetch it again afterwards.
    """
    return {"csrf_token": get_token(request)}


@router.post(
    "/signup",
    auth=csrf_only,
    throttle=[IPRateLimit("signup-ip", "60/h")],
    response={201: UserOut, 400: MessageOut, 409: MessageOut},
)
def signup(request: HttpRequest, data: CredentialsIn) -> Status[User]:
    """Create an account and sign in to it."""
    _check_password(data.password, User(email=data.email))
    try:
        with transaction.atomic():
            user = User.objects.create_user(data.email, data.password)
    except IntegrityError:
        raise HttpError(409, "An account with this email already exists.") from None
    login(request, user)
    return Status(201, user)


@router.post(
    "/login",
    auth=csrf_only,
    throttle=[login_ip_limit, login_email_limit],
    response={200: UserOut, 401: MessageOut},
)
def sign_in(request: HttpRequest, data: CredentialsIn) -> User:
    """Sign in. The error is the same whether the email or the password is wrong."""
    user = authenticate(request, username=data.email, password=data.password)
    if not isinstance(user, User):
        raise HttpError(401, "Wrong email or password.")
    login(request, user)
    return user


@router.post("/logout", response={204: None})
def sign_out(request: HttpRequest) -> Status[None]:
    logout(request)
    return Status(204, None)


@router.get("/me", response=UserOut)
def me(request: HttpRequest) -> object:
    """Return the signed-in user, or 401."""
    return request.user


@router.post(
    "/password-reset",
    auth=csrf_only,
    throttle=[IPRateLimit("reset-ip", "60/h"), EmailRateLimit("reset-email", "5/h")],
    response={202: MessageOut},
)
def request_password_reset(request: HttpRequest, data: PasswordResetIn) -> Status[dict[str, str]]:
    """Email a reset link. The response is the same if the email has no account."""
    user = User.objects.filter(email=data.email, is_active=True).first()
    if user:
        send_password_reset(user)
    return Status(202, {"detail": "If that email has an account, a reset link is on its way."})


@router.post(
    "/password-reset/confirm",
    auth=csrf_only,
    throttle=[IPRateLimit("reset-confirm-ip", "60/h")],
    response={204: None, 400: MessageOut},
)
def confirm_password_reset(request: HttpRequest, data: PasswordResetConfirmIn) -> Status[None]:
    """Set a new password. This also signs the user out everywhere."""
    with transaction.atomic():
        # The lock stops two requests from both using the same link.
        user = _user_from_uid(data.uid)
        if user is None or not default_token_generator.check_token(user, data.token):
            raise HttpError(400, "This reset link is invalid or has expired.")
        _check_password(data.password, user)
        user.set_password(data.password)
        user.save(update_fields=["password"])
    return Status(204, None)


def _user_from_uid(uid: str) -> User | None:
    try:
        pk = int(urlsafe_base64_decode(uid))
    except ValueError:
        return None
    return User.objects.select_for_update().filter(pk=pk, is_active=True).first()
