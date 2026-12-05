"""Records data API: the person registry (and, below, form entries and exports).

Every endpoint is checked through records.permissions; person endpoints check the person's type.
"""
from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user
from ..models import User
from ..records import service
from ..records.models import Dataset, Entry, Person, PersonType
from ..records.permissions import ensure, require
from ..records.schemas import ArchiveIn
from ..records.structure import profile_items

router = APIRouter(prefix="/api/admin/records", tags=["admin: records"])
PAGE_SIZE = 25


class PersonIn(BaseModel):
    values: dict[str, Any] = Field(default_factory=dict)
    updated_at: str | None = None


def invalid(errors: dict[str, str]) -> JSONResponse:
    return JSONResponse({"detail": service.INVALID, "errors": errors}, status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)


def stale() -> JSONResponse:
    return JSONResponse({"detail": service.STALE}, status_code=status.HTTP_409_CONFLICT)


def _person_type(db: Session, person_type_id: int) -> PersonType:
    t = db.get(PersonType, person_type_id)
    if t is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Person type not found.")
    return t


def load_person(db: Session, user: User, person_id: int, action: str) -> Person:
    p = db.get(Person, person_id)
    if p is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Record not found.")
    ensure(user, action, person_type_id=p.person_type_id)
    return p


# ---------------------------------------------------------------- persons
@router.get("/person-types/{person_type_id}/persons")
def list_persons(
    person_type_id: int,
    request: Request,
    q: str = "",
    page: int = 1,
    archived: int = 0,
    db: Session = Depends(get_db),
    user: User = Depends(require("records.view")),
):
    t = _person_type(db, person_type_id)
    items = profile_items(db, t.id)
    by_key = {str(i.attribute_id): i for i in items}
    conditions = [Person.person_type_id == t.id, Person.is_archived.is_(bool(archived))]
    for name, value in request.query_params.items():
        if name.startswith("f_") and value and name[2:] in by_key:
            key = name[2:]
            probe = {key: [value]} if by_key[key].attribute.value_type == "multi_option" else {key: value}
            conditions.append(Person.values.contains(probe))
    searchable = [k for k, i in by_key.items() if i.searchable]
    for word in q.split()[:5]:
        if searchable:
            conditions.append(or_(*[Person.values[k].astext.ilike(f"%{word}%") for k in searchable]))
    total = db.scalar(select(func.count(Person.id)).where(*conditions)) or 0
    page = max(1, page)
    persons = db.scalars(
        select(Person).where(*conditions).order_by(Person.updated_at.desc(), Person.id.desc()).offset((page - 1) * PAGE_SIZE).limit(PAGE_SIZE)
    ).all()
    return {
        "items": service.list_rows(db, persons, items, (t.name or {}).get("en", "")),
        "total": total,
        "page": page,
        "pages": max(1, -(-total // PAGE_SIZE)),
        "columns": [{"attribute_id": i.attribute_id, "name": i.attribute.name or {}} for i in items if i.show_in_list],
    }


@router.post("/person-types/{person_type_id}/persons", status_code=status.HTTP_201_CREATED)
def create_person(person_type_id: int, payload: PersonIn, db: Session = Depends(get_db), user: User = Depends(require("records.create"))):
    _person_type(db, person_type_id)
    try:
        p = service.save_person(db, user, person_type_id, payload.values)
    except service.ValidationFailed as e:
        db.rollback()
        return invalid(e.errors)
    db.commit()
    return service.person_out(db, p)


@router.get("/persons/{person_id}")
def get_person(person_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = load_person(db, user, person_id, "records.view")
    return {**service.person_out(db, p), "forms": service.person_forms(db, p)}


@router.put("/persons/{person_id}")
def update_person(person_id: int, payload: PersonIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = load_person(db, user, person_id, "records.edit")
    try:
        service.save_person(db, user, p.person_type_id, payload.values, p, payload.updated_at)
    except service.ValidationFailed as e:
        db.rollback()
        return invalid(e.errors)
    except service.StaleRecord:
        db.rollback()
        return stale()
    db.commit()
    return service.person_out(db, p)


@router.post("/persons/{person_id}/archive")
def archive_person(person_id: int, payload: ArchiveIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = load_person(db, user, person_id, "records.delete" if payload.archived else "records.edit")
    service.set_archived(db, user, p, payload.archived)
    db.commit()
    return service.person_out(db, p)


@router.delete("/persons/{person_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_person(person_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = load_person(db, user, person_id, "records.delete")
    if not p.is_archived:
        raise HTTPException(status.HTTP_409_CONFLICT, "Archive the record first, then delete it permanently.")
    service.delete_person(db, user, p)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/persons/{person_id}/history")
def person_history(person_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = load_person(db, user, person_id, "records.view")
    return service.history_out(db, p.id)


# ---------------------------------------------------------------- form entries
class EntryIn(BaseModel):
    dataset_id: int | None = None
    entry_date: date | None = None
    values: dict[str, Any] = Field(default_factory=dict)
    updated_at: str | None = None


def _dataset(db: Session, dataset_id: int | None) -> Dataset:
    d = db.get(Dataset, dataset_id) if dataset_id else None
    if d is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Form not found.")
    return d


def refused(e: service.Refused) -> JSONResponse:
    return JSONResponse({"detail": e.message}, status_code=e.status_code)


@router.get("/persons/{person_id}/entries")
def list_entries(person_id: int, dataset_id: int | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = load_person(db, user, person_id, "records.view")
    q = select(Entry).where(Entry.person_id == p.id)
    if dataset_id is not None:
        ensure(user, "records.view", dataset_id=dataset_id)
        q = q.where(Entry.dataset_id == dataset_id)
    rows = db.scalars(q.order_by(Entry.entry_date.desc(), Entry.id.desc()))
    return [service.entry_out(db, e) for e in rows]


@router.post("/persons/{person_id}/entries", status_code=status.HTTP_201_CREATED)
def create_entry(person_id: int, payload: EntryIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = load_person(db, user, person_id, "records.create")
    d = _dataset(db, payload.dataset_id)
    ensure(user, "records.create", dataset_id=d.id)
    try:
        e = service.save_entry(db, user, p, d, payload.values, payload.entry_date)
    except service.ValidationFailed as err:
        db.rollback()
        return invalid(err.errors)
    except service.Refused as err:
        db.rollback()
        return refused(err)
    db.commit()
    return service.entry_out(db, e)


def _entry(db: Session, user: User, entry_id: int, action: str) -> tuple[Entry, Person, Dataset]:
    e = db.get(Entry, entry_id)
    if e is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entry not found.")
    p = load_person(db, user, e.person_id, action)
    ensure(user, action, dataset_id=e.dataset_id)
    return e, p, db.get(Dataset, e.dataset_id)


@router.get("/entries/{entry_id}")
def get_entry(entry_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    e, _, _ = _entry(db, user, entry_id, "records.view")
    return service.entry_out(db, e)


@router.put("/entries/{entry_id}")
def update_entry(entry_id: int, payload: EntryIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    e, p, d = _entry(db, user, entry_id, "records.edit")
    try:
        service.save_entry(db, user, p, d, payload.values, payload.entry_date, e, payload.updated_at)
    except service.ValidationFailed as err:
        db.rollback()
        return invalid(err.errors)
    except service.StaleRecord:
        db.rollback()
        return stale()
    except service.Refused as err:
        db.rollback()
        return refused(err)
    db.commit()
    return service.entry_out(db, e)


@router.delete("/entries/{entry_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_entry(entry_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    e, _, _ = _entry(db, user, entry_id, "records.delete")
    service.delete_entry(db, user, e)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- CSV export
def _csv(content: bytes, name: str) -> Response:
    filename = f"{name}-{service.now().date().isoformat()}.csv"
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/person-types/{person_type_id}/export.csv")
def export_people(person_type_id: int, db: Session = Depends(get_db), user: User = Depends(require("records.view"))):
    t = _person_type(db, person_type_id)
    return _csv(service.export_profiles(db, t.id), t.code)


@router.get("/datasets/{dataset_id}/export.csv")
def export_form(dataset_id: int, db: Session = Depends(get_db), user: User = Depends(require("records.view"))):
    d = _dataset(db, dataset_id)
    ensure(user, "records.view", person_type_id=d.person_type_id)
    return _csv(service.export_entries(db, d), d.code)
