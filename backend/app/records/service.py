"""Saving and reading records (persons and their form entries) safely.

Every save: validate against the configured structure, refuse stale saves (someone else saved
first), keep unique values unique (database constraint), and write who changed what to history —
all in one transaction.
"""
import csv
import io
from datetime import date, datetime, timezone
from typing import Any

from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..models import User
from .models import Attribute, Dataset, Entry, Person, PersonType, PersonTypeAttribute, RecordHistory, UniqueValue
from .structure import dataset_specs, labels_for, profile_items, profile_specs
from .validation import AttributeSpec, display_value, unique_key, validate_values

INVALID = "Some values need attention."
STALE = "Someone else changed this record. Reload to see their changes."
TAKEN = "This value is already used by another record."


class ValidationFailed(Exception):
    def __init__(self, errors: dict[str, str]):
        super().__init__(INVALID)
        self.errors = errors


class StaleRecord(Exception):
    pass


def now() -> datetime:
    return datetime.now(timezone.utc)


def check_fresh(updated_at: datetime, expected: str | None) -> None:
    """Refuse the save when the record changed after the client loaded it."""
    if expected is None:
        return
    try:
        seen = datetime.fromisoformat(expected)
    except ValueError as e:
        raise StaleRecord() from e
    if seen.tzinfo is None:
        seen = seen.replace(tzinfo=timezone.utc)
    if abs((updated_at - seen).total_seconds()) > 0.000001:
        raise StaleRecord()


def diff(before: dict, after: dict) -> dict[str, list]:
    return {k: [before.get(k), after.get(k)] for k in sorted(set(before) | set(after)) if before.get(k) != after.get(k)}


def add_history(db: Session, user: User | None, kind: str, record_id: int, person_id: int, action: str, changes: dict | None) -> None:
    db.add(RecordHistory(kind=kind, record_id=record_id, person_id=person_id, action=action, changes=changes or None, user_id=user.id if user else None))


def split_known(raw: dict, specs: dict[str, AttributeSpec], previous: dict) -> tuple[dict, dict]:
    """Values for the configured fields, and values the record holds for fields no longer shown.

    A value of an attribute that was taken off the profile/form is kept as it was (it is
    hidden, not deleted); anything else the client sends that is not on the form is an error.
    """
    known, hidden = {}, {}
    for key, value in raw.items():
        key = str(key)
        if key in specs:
            known[key] = value
        elif key in previous and previous[key] == value:
            hidden[key] = value
        else:
            known[key] = value  # validate_values reports it as "not on the form"
    for key, value in previous.items():
        if key not in specs:
            hidden.setdefault(key, value)
    return known, hidden


# ---------------------------------------------------------------- persons
def _unique_errors(db: Session, person_type_id: int, specs, unique: set[str], clean: dict, person_id: int | None) -> dict[str, str]:
    errors = {}
    for key in unique:
        if key not in clean:
            continue
        q = select(UniqueValue.id).where(
            UniqueValue.attribute_id == int(key),
            UniqueValue.person_type_id == person_type_id,
            UniqueValue.value_key == unique_key(specs[key], clean[key]),
        )
        if person_id is not None:
            q = q.where(UniqueValue.person_id != person_id)
        if db.scalar(q) is not None:
            errors[key] = TAKEN
    return errors


def _sync_unique(db: Session, person: Person, specs, unique: set[str]) -> None:
    """Rewrite the person's keys for the profile's unique attributes.

    Keys of attributes not in `unique` are left alone: those of an archived attribute stay so
    that restoring it keeps the values unique; Data setup removes keys when Unique is switched off.
    """
    db.execute(delete(UniqueValue).where(UniqueValue.person_id == person.id, UniqueValue.attribute_id.in_([int(k) for k in unique])))
    for key in unique:
        if key in person.values:
            db.add(UniqueValue(attribute_id=int(key), person_type_id=person.person_type_id, value_key=unique_key(specs[key], person.values[key]), person_id=person.id))


def save_person(
    db: Session,
    user: User,
    person_type_id: int,
    raw: dict[str, Any],
    person: Person | None = None,
    expected_updated_at: str | None = None,
) -> Person:
    if person is not None:
        # Lock the row so two saves of the same record are handled one after the other.
        db.execute(select(Person.id).where(Person.id == person.id).with_for_update())
        db.refresh(person)
        check_fresh(person.updated_at, expected_updated_at)
    previous = dict(person.values) if person else {}
    specs, required, unique = profile_specs(db, person_type_id)
    known, hidden = split_known(raw, specs, previous)
    clean, errors = validate_values(specs, known, required, previous)
    errors.update(_unique_errors(db, person_type_id, specs, unique, clean, person.id if person else None))
    if errors:
        raise ValidationFailed(errors)
    values = {**hidden, **clean}
    stamp = now()
    if person is None:
        person = Person(person_type_id=person_type_id, values=values, created_by_id=user.id, updated_by_id=user.id, created_at=stamp, updated_at=stamp)
        db.add(person)
        db.flush()
        add_history(db, user, "person", person.id, person.id, "create", diff({}, values))
    else:
        changes = diff(previous, values)
        person.values, person.updated_by_id, person.updated_at = values, user.id, stamp
        add_history(db, user, "person", person.id, person.id, "update", changes)
    try:
        with db.begin_nested():
            _sync_unique(db, person, specs, unique)
            db.flush()
    except IntegrityError:
        # Another save took the same value between our check and our write: the database
        # constraint stopped the duplicate. Report it under the field like the normal check.
        errors = _unique_errors(db, person_type_id, specs, unique, clean, person.id) or {k: TAKEN for k in unique if k in clean}
        raise ValidationFailed(errors) from None
    return person


def set_archived(db: Session, user: User, person: Person, archived: bool) -> None:
    person.is_archived = archived
    person.updated_at, person.updated_by_id = now(), user.id
    add_history(db, user, "person", person.id, person.id, "archive" if archived else "restore", None)


def delete_person(db: Session, user: User, person: Person) -> None:
    """Remove the person, their entries and unique keys. History keeps only that it happened."""
    db.execute(update(RecordHistory).where(RecordHistory.person_id == person.id).values(changes=None))
    add_history(db, user, "person", person.id, person.id, "delete", None)
    db.delete(person)


# ---------------------------------------------------------------- reading
def _user_names(db: Session, ids) -> dict[int, str]:
    ids = {i for i in ids if i}
    if not ids:
        return {}
    return {u.id: (u.full_name or u.username) for u in db.scalars(select(User).where(User.id.in_(ids)))}


def display_name(person: Person, title_keys: list[str], type_name: str) -> str:
    parts = [str(person.values.get(k)).strip() for k in title_keys if person.values.get(k) not in (None, "")]
    return " ".join(parts) or f"{type_name} #{person.id}"


def title_keys(items: list[PersonTypeAttribute]) -> list[str]:
    return [str(i.attribute_id) for i in items if i.is_title]


def person_out(db: Session, person: Person) -> dict:
    items = profile_items(db, person.person_type_id)
    ptype = db.get(PersonType, person.person_type_id)
    names = _user_names(db, [person.created_by_id, person.updated_by_id])
    return {
        "id": person.id,
        "person_type_id": person.person_type_id,
        "values": person.values,
        "display_name": display_name(person, title_keys(items), (ptype.name or {}).get("en", "")),
        "is_archived": person.is_archived,
        "created_at": person.created_at.isoformat(),
        "updated_at": person.updated_at.isoformat(),
        "created_by": names.get(person.created_by_id),
        "updated_by": names.get(person.updated_by_id),
    }


def list_rows(db: Session, persons: list[Person], items: list[PersonTypeAttribute], type_name: str) -> list[dict]:
    columns = [i for i in items if i.show_in_list]
    specs, _, _ = profile_specs(db, items[0].person_type_id) if items else ({}, set(), set())
    labels = labels_for(db, [i.attribute_id for i in columns])
    keys = title_keys(items)
    rows = []
    for p in persons:
        rows.append({
            "id": p.id,
            "display_name": display_name(p, keys, type_name),
            "columns": {str(i.attribute_id): display_value(specs[str(i.attribute_id)], p.values.get(str(i.attribute_id)), labels.get(str(i.attribute_id), {})) for i in columns},
            "updated_at": p.updated_at.isoformat(),
            "is_archived": p.is_archived,
        })
    return rows


def history_out(db: Session, person_id: int) -> list[dict]:
    rows = db.scalars(select(RecordHistory).where(RecordHistory.person_id == person_id).order_by(RecordHistory.id.desc())).all()
    names = _user_names(db, [r.user_id for r in rows])
    return [
        {"id": r.id, "kind": r.kind, "record_id": r.record_id, "action": r.action, "changes": r.changes or {}, "user": names.get(r.user_id), "at": r.at.isoformat()}
        for r in rows
    ]


# ---------------------------------------------------------------- form entries
ONCE_TAKEN = "This form is already filled in for this person. Edit it instead."
WRONG_TYPE = "This form is not for this kind of person."
FORM_OFF = "This form is turned off."


class Refused(Exception):
    """A request that cannot be carried out as asked (status + message for staff)."""

    def __init__(self, status_code: int, message: str):
        super().__init__(message)
        self.status_code = status_code
        self.message = message


def save_entry(
    db: Session,
    user: User,
    person: Person,
    dataset: "Dataset",
    raw: dict[str, Any],
    entry_date: "date | None",
    entry: "Entry | None" = None,
    expected_updated_at: str | None = None,
) -> "Entry":
    if dataset.person_type_id != person.person_type_id:
        raise Refused(422, WRONG_TYPE)
    if entry is None and not dataset.is_active:
        raise Refused(409, FORM_OFF)
    # Lock the person: a "once" form cannot be filled in twice by two staff at the same moment.
    db.execute(select(Person.id).where(Person.id == person.id).with_for_update())
    if entry is None and dataset.repeat == "once":
        if db.scalar(select(Entry.id).where(Entry.person_id == person.id, Entry.dataset_id == dataset.id)) is not None:
            raise Refused(409, ONCE_TAKEN)
    if entry is not None:
        db.execute(select(Entry.id).where(Entry.id == entry.id).with_for_update())
        db.refresh(entry)
        check_fresh(entry.updated_at, expected_updated_at)
    previous = dict(entry.values) if entry else {}
    specs, required = dataset_specs(db, dataset.id)
    known, hidden = split_known(raw, specs, previous)
    clean, errors = validate_values(specs, known, required, previous)
    if errors:
        raise ValidationFailed(errors)
    values = {**hidden, **clean}
    stamp = now()
    if entry is None:
        entry = Entry(
            person_id=person.id, dataset_id=dataset.id, entry_date=entry_date or stamp.date(), values=values,
            created_by_id=user.id, updated_by_id=user.id, created_at=stamp, updated_at=stamp,
        )
        db.add(entry)
        db.flush()
        add_history(db, user, "entry", entry.id, person.id, "create", diff({}, values))
    else:
        changes = diff(previous, values)
        if entry_date and entry_date != entry.entry_date:
            changes["entry_date"] = [entry.entry_date.isoformat(), entry_date.isoformat()]
            entry.entry_date = entry_date
        entry.values, entry.updated_by_id, entry.updated_at = values, user.id, stamp
        add_history(db, user, "entry", entry.id, person.id, "update", changes)
    db.flush()
    return entry


def delete_entry(db: Session, user: User, entry: "Entry") -> None:
    add_history(db, user, "entry", entry.id, entry.person_id, "delete", diff(entry.values, {}))
    db.delete(entry)


def entry_out(db: Session, e: "Entry") -> dict:
    names = _user_names(db, [e.created_by_id, e.updated_by_id])
    return {
        "id": e.id,
        "person_id": e.person_id,
        "dataset_id": e.dataset_id,
        "entry_date": e.entry_date.isoformat(),
        "values": e.values,
        "created_at": e.created_at.isoformat(),
        "updated_at": e.updated_at.isoformat(),
        "created_by": names.get(e.created_by_id),
        "updated_by": names.get(e.updated_by_id),
    }


def person_forms(db: Session, person: Person) -> list[dict]:
    """The forms of the person's type (active ones, and turned-off ones that hold entries)."""
    out = []
    for d in db.scalars(select(Dataset).where(Dataset.person_type_id == person.person_type_id).order_by(Dataset.id)):
        count = db.scalar(select(func.count(Entry.id)).where(Entry.person_id == person.id, Entry.dataset_id == d.id)) or 0
        if not d.is_active and not count:
            continue
        last = db.scalar(select(func.max(Entry.entry_date)).where(Entry.person_id == person.id, Entry.dataset_id == d.id))
        out.append({"dataset_id": d.id, "name": d.name or {}, "repeat": d.repeat, "entries": count, "last_entry_date": last.isoformat() if last else None})
    return out


# ---------------------------------------------------------------- CSV export
_FORMULA_START = ("=", "+", "-", "@", "\t", "\r")


def csv_cell(spec: AttributeSpec | None, value: Any, labels: dict[str, str]) -> str:
    """A cell as people read it; text that a spreadsheet would run as a formula is neutralised."""
    text = display_value(spec, value, labels) if spec else ("" if value is None else str(value))
    if spec and spec.value_type in ("integer", "number"):
        return text
    return "'" + text if text.startswith(_FORMULA_START) else text


def to_csv(header: list[str], rows: list[list[str]]) -> bytes:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow([csv_cell(None, h, {}) for h in header])
    writer.writerows(rows)
    return "\ufeff".encode("utf-8") + out.getvalue().encode("utf-8")  # BOM: Excel reads Lao text correctly


def export_profiles(db: Session, person_type_id: int) -> bytes:
    items = profile_items(db, person_type_id)
    specs, _, _ = profile_specs(db, person_type_id)
    keys = [str(i.attribute_id) for i in items]
    labels = labels_for(db, keys)
    header = [(i.attribute.name or {}).get("en") or i.attribute.code for i in items] + ["Updated"]
    rows = []
    for p in db.scalars(select(Person).where(Person.person_type_id == person_type_id, Person.is_archived.is_(False)).order_by(Person.id)):
        rows.append([csv_cell(specs[k], p.values.get(k), labels.get(k, {})) for k in keys] + [p.updated_at.date().isoformat()])
    return to_csv(header, rows)


def export_entries(db: Session, dataset: "Dataset") -> bytes:
    items = profile_items(db, dataset.person_type_id)
    ptype = db.get(PersonType, dataset.person_type_id)
    pspecs, _, unique = profile_specs(db, dataset.person_type_id)
    id_keys = [str(i.attribute_id) for i in items if str(i.attribute_id) in unique]
    fspecs, _ = dataset_specs(db, dataset.id)
    fkeys = list(fspecs)
    labels = labels_for(db, id_keys + fkeys)
    names = {str(a.id): (a.name or {}).get("en") or a.code for a in db.scalars(select(Attribute).where(Attribute.id.in_([int(k) for k in id_keys + fkeys] or [0])))}
    header = ["Person"] + [names[k] for k in id_keys] + ["Date"] + [names[k] for k in fkeys]
    keys = title_keys(items)
    rows = []
    q = (
        select(Entry, Person)
        .join(Person, Person.id == Entry.person_id)
        .where(Entry.dataset_id == dataset.id, Person.is_archived.is_(False))
        .order_by(Person.id, Entry.entry_date)
    )
    for e, p in db.execute(q):
        rows.append(
            [csv_cell(None, display_name(p, keys, (ptype.name or {}).get("en", "")), {})]
            + [csv_cell(pspecs[k], p.values.get(k), labels.get(k, {})) for k in id_keys]
            + [e.entry_date.isoformat()]
            + [csv_cell(fspecs[k], e.values.get(k), labels.get(k, {})) for k in fkeys]
        )
    return to_csv(header, rows)
