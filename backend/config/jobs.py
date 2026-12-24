"""Shared by the background tasks of every app."""

from django.db.models import CharField, Exists, Model, OuterRef, QuerySet, Value
from django.db.models.functions import Cast, Concat
from procrastinate.contrib.django.models import ProcrastinateJob


def without_job[M: Model](rows: QuerySet[M], lock: str, field: str = "pk") -> QuerySet[M]:
    """The rows that no job will finish. A row's job has `lock` and then `field` as its lock."""
    name = Concat(Value(lock), Cast(OuterRef(field), CharField()))
    job = ProcrastinateJob.objects.filter(lock=name, status__in=["todo", "doing"])
    return rows.filter(~Exists(job))
