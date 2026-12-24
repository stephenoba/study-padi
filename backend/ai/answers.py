"""What comes back when a model is asked to write something, and what can go wrong."""

from dataclasses import dataclass


@dataclass
class Answer:
    """JSON that should follow the schema. Check it: no model is certain to."""

    text: str
    input_tokens: int = 0
    output_tokens: int = 0


class WriterUnavailable(Exception):
    """The model can't be reached. Trying later may work."""

    # What to show once there are no tries left. The exception's own text is for the log.
    shown = "The model can't be reached right now. Try again later."


class WriterBusy(WriterUnavailable):
    """The model's owner wants fewer requests for a while."""

    shown = "OpenAI is limiting how fast your account can go. Wait a few minutes, then try again."


class UnusableAnswer(WriterUnavailable):
    """The model wrote something that isn't what was asked for. Another try may be better."""

    shown = "The model's answer couldn't be used. Try again, or choose another in Settings."

    def __init__(self, problem: str, input_tokens: int = 0, output_tokens: int = 0) -> None:
        super().__init__(problem)
        self.input_tokens = input_tokens  # paid for all the same
        self.output_tokens = output_tokens


class WriterRefused(Exception):
    """Trying again won't help until something is changed. The message is fit to show."""
