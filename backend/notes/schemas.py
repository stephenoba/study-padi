from datetime import datetime

from ninja import Schema


class NoteOut(Schema):
    id: int
    name: str
    kind: str
    size: int
    status: str
    progress: int = 0  # percent embedded
    error: str
    created_at: datetime


class PassageOut(Schema):
    note_id: int
    note_name: str
    location: str
    text: str
    score: float
