from django.conf import settings
from django.contrib.admin.views.decorators import staff_member_required
from ninja import NinjaAPI

from accounts.api import router as auth_router
from accounts.security import SessionAuth
from ai.api import router as ai_router
from courses.api import router as courses_router
from lessons.api import router as lessons_router
from notes.api import router as notes_router

# Endpoints need a signed-in user unless they opt out with auth=None or auth=csrf_only.
api = NinjaAPI(
    title="study_padi API",
    version="0.1.0",
    auth=SessionAuth(),
    docs_decorator=None if settings.DEBUG else staff_member_required,
)
api.add_router("/auth", auth_router)
api.add_router("/ai-settings", ai_router)
api.add_router("/courses", courses_router)
api.add_router("/courses/{int:course_id}/notes", notes_router)
api.add_router("/courses/{int:course_id}/lessons", lessons_router)
