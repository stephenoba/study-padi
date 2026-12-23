import logging
from threading import Thread
from urllib.parse import urlencode

from django.conf import settings
from django.contrib.auth.tokens import default_token_generator
from django.core.mail import EmailMessage
from django.utils.encoding import force_bytes
from django.utils.http import urlsafe_base64_encode

from accounts.models import User

logger = logging.getLogger(__name__)


def _send(message: EmailMessage) -> None:
    try:
        message.send()
    except Exception:
        logger.exception("Could not send email %r", message.subject)


def send_password_reset(user: User) -> None:
    """Email a reset link without making the request wait.

    Waiting for the mail server would make requests for real accounts slower, which
    reveals who has one. Move this to the job queue once the project has one: a thread
    doesn't retry, and is lost if the process stops.
    """
    # After the # because browsers never send that part to a server, so it stays out of logs.
    fragment = urlencode(
        {
            "uid": urlsafe_base64_encode(force_bytes(user.pk)),
            "token": default_token_generator.make_token(user),
        }
    )
    message = EmailMessage(
        subject="Reset your study_padi password",
        body=(
            "Someone asked to reset the password for your study_padi account.\n\n"
            f"Choose a new password here:\n{settings.FRONTEND_URL}/reset-password#{fragment}\n\n"
            "The link works once and expires in an hour. "
            "If this wasn't you, you can ignore this email."
        ),
        to=[user.email],
    )
    Thread(target=_send, args=(message,)).start()
