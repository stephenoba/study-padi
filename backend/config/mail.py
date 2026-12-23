from django.core.mail import EmailMessage
from django.core.mail.backends.console import EmailBackend


class ReadableConsoleBackend(EmailBackend):
    """Print emails as plain text, so that links in them can be copied.

    Django's own console backend prints the encoded message, which splits long links.
    """

    def write_message(self, message: EmailMessage) -> None:
        line = "-" * 70
        header = f"To: {', '.join(message.to)}\nSubject: {message.subject}"
        self.stream.write(f"{line}\n{header}\n\n{message.body}\n{line}\n")
