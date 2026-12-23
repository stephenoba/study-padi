from collections.abc import Callable

from django.conf import settings
from django.http import HttpRequest, HttpResponse, JsonResponse


class RequestSizeMiddleware:
    """Refuse a request that is too large before reading any of it."""

    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        try:
            length = int(request.META.get("CONTENT_LENGTH") or 0)
        except ValueError:
            length = 0  # Django treats it as an empty body too
        if length > settings.MAX_REQUEST_BYTES:
            megabytes = settings.MAX_UPLOAD_MEGABYTES
            message = f"This file is too large. The limit is {megabytes} MB."
            return JsonResponse({"detail": message}, status=413)
        return self.get_response(request)
