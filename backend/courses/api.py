from django.db import IntegrityError, transaction
from django.db.models import Count, Q, QuerySet
from django.http import HttpRequest
from django.shortcuts import get_object_or_404
from ninja import Router, Status
from ninja.errors import HttpError

from accounts.schemas import MessageOut
from accounts.security import current_user
from courses.models import Course
from courses.schemas import CourseIn, CourseOut, CourseSummaryOut

router = Router(tags=["courses"])


@router.get("", response=list[CourseSummaryOut])
def list_courses(request: HttpRequest) -> QuerySet[Course]:
    """Return the signed-in student's courses, by code, with the state of their files."""
    return (
        Course.objects.filter(owner=current_user(request))
        .annotate(
            files_ready=Count("notes", filter=Q(notes__status="ready")),
            files_processing=Count("notes", filter=Q(notes__status="processing")),
            files_failed=Count("notes", filter=Q(notes__status="failed")),
        )
        .order_by("code", "id")
    )


@router.get("/{int:course_id}", response={200: CourseOut, 404: MessageOut})
def get_course(request: HttpRequest, course_id: int) -> Course:
    return get_object_or_404(Course, pk=course_id, owner=current_user(request))


@router.post("", response={201: CourseOut, 409: MessageOut})
def create_course(request: HttpRequest, data: CourseIn) -> Status[Course]:
    """Create a course. The code can't match another of the student's courses."""
    try:
        with transaction.atomic():
            course = Course.objects.create(owner=current_user(request), **data.dict())
    except IntegrityError as error:
        if "course_code_unique_per_owner" not in str(error):
            raise
        raise HttpError(409, "You already have a course with this code.") from None
    return Status(201, course)
