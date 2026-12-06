"""Records setup API: attributes and option sets (person types and forms are added below them).

Reading the structure needs `records.view` (the record screens render forms from it);
changing it needs `records.setup`.
"""
from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import delete, exists, func, or_, select
from sqlalchemy.orm import Session, selectinload

from ..database import get_db
from ..records.models import Attribute, Dataset, DatasetField, DatasetSection, Entry, Option, OptionSet, Person, PersonType, PersonTypeAttribute, UniqueValue
from ..records.permissions import require
from ..records.schemas import ArchiveIn, AttributeIn, DatasetIn, OptionSetIn, PersonTypeIn, ProfileItemIn
from ..records.structure import profile_items, spec_for
from ..records.validation import OPTION_TYPES, unique_key

router = APIRouter(prefix="/api/admin/records", tags=["admin: records setup"])
# Data setup reads the same lists the Records screens use.
VIEW = [Depends(require("records.view", "records.setup"))]
SETUP = [Depends(require("records.setup"))]


# ---------------------------------------------------------------- helpers
def has_values(db: Session, attribute_id: int) -> bool:
    key = str(attribute_id)
    return bool(
        db.scalar(select(exists().where(Person.values.has_key(key))))
        or db.scalar(select(exists().where(Entry.values.has_key(key))))
    )


def _usage(db: Session, a: Attribute) -> dict:
    profiles = db.scalar(select(func.count(PersonTypeAttribute.id)).where(PersonTypeAttribute.attribute_id == a.id)) or 0
    forms = db.scalar(
        select(func.count(func.distinct(DatasetSection.dataset_id)))
        .join(DatasetField, DatasetField.section_id == DatasetSection.id)
        .where(DatasetField.attribute_id == a.id)
    ) or 0
    return {"profiles": profiles, "forms": forms, "values": has_values(db, a.id)}


def attribute_out(db: Session, a: Attribute, with_usage: bool = True) -> dict:
    out = {
        "id": a.id,
        "code": a.code,
        "name": a.name or {},
        "description": a.description or {},
        "value_type": a.value_type,
        "option_set_id": a.option_set_id,
        "rules": a.rules or {},
        "is_archived": a.is_archived,
    }
    if with_usage:
        out["usage"] = _usage(db, a)
    return out


def option_set_out(s: OptionSet) -> dict:
    return {
        "id": s.id,
        "code": s.code,
        "name": s.name or {},
        "options": [{"id": o.id, "code": o.code, "label": o.label or {}, "is_active": o.is_active} for o in s.options],
    }


def _attribute(db: Session, attribute_id: int) -> Attribute:
    a = db.get(Attribute, attribute_id)
    if a is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Attribute not found.")
    return a


def _option_set(db: Session, set_id: int) -> OptionSet:
    s = db.scalar(select(OptionSet).where(OptionSet.id == set_id).options(selectinload(OptionSet.options)))
    if s is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Option set not found.")
    return s


def _check_option_set(db: Session, payload: AttributeIn) -> None:
    if payload.option_set_id is not None and db.get(OptionSet, payload.option_set_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Choose an existing option set.")


def _code_taken(db: Session, model, code: str, exclude_id: int | None = None) -> bool:
    q = select(model.id).where(model.code == code)
    if exclude_id is not None:
        q = q.where(model.id != exclude_id)
    return db.scalar(q) is not None


def option_in_use(db: Session, option_set_id: int, code: str) -> bool:
    """Is this option code stored in any person or entry, by any attribute using the set?"""
    attrs = db.scalars(select(Attribute).where(Attribute.option_set_id == option_set_id)).all()
    for a in attrs:
        key = str(a.id)
        probe = {key: [code]} if a.value_type == "multi_option" else {key: code}
        if db.scalar(select(exists().where(or_(Person.values.contains(probe))))) or db.scalar(
            select(exists().where(Entry.values.contains(probe)))
        ):
            return True
    return False


# ---------------------------------------------------------------- attributes
@router.get("/attributes", dependencies=VIEW)
def list_attributes(db: Session = Depends(get_db)):
    rows = db.scalars(select(Attribute).order_by(Attribute.is_archived, Attribute.code))
    return [attribute_out(db, a) for a in rows]


@router.post("/attributes", status_code=status.HTTP_201_CREATED, dependencies=SETUP)
def create_attribute(payload: AttributeIn, db: Session = Depends(get_db)):
    if _code_taken(db, Attribute, payload.code):
        raise HTTPException(status.HTTP_409_CONFLICT, "An attribute with this code already exists.")
    _check_option_set(db, payload)
    a = Attribute(**payload.model_dump())
    db.add(a)
    db.commit()
    return attribute_out(db, a)


@router.get("/attributes/{attribute_id}", dependencies=VIEW)
def get_attribute(attribute_id: int, db: Session = Depends(get_db)):
    return attribute_out(db, _attribute(db, attribute_id))


@router.put("/attributes/{attribute_id}", dependencies=SETUP)
def update_attribute(attribute_id: int, payload: AttributeIn, db: Session = Depends(get_db)):
    a = _attribute(db, attribute_id)
    if _code_taken(db, Attribute, payload.code, exclude_id=a.id):
        raise HTTPException(status.HTTP_409_CONFLICT, "An attribute with this code already exists.")
    changes_shape = payload.code != a.code or payload.value_type != a.value_type or (
        payload.value_type in OPTION_TYPES and payload.option_set_id != a.option_set_id
    )
    if changes_shape and has_values(db, a.id):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This attribute already has values, so its code, type and option set cannot change. Create a new attribute instead.",
        )
    _check_option_set(db, payload)
    for k, v in payload.model_dump().items():
        setattr(a, k, v)
    db.commit()
    return attribute_out(db, a)


@router.post("/attributes/{attribute_id}/archive", dependencies=SETUP)
def archive_attribute(attribute_id: int, payload: ArchiveIn, db: Session = Depends(get_db)):
    a = _attribute(db, attribute_id)
    a.is_archived = payload.archived
    db.commit()
    return attribute_out(db, a)


@router.delete("/attributes/{attribute_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=SETUP)
def delete_attribute(attribute_id: int, db: Session = Depends(get_db)):
    a = _attribute(db, attribute_id)
    usage = _usage(db, a)
    if usage["values"] or usage["profiles"] or usage["forms"]:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This attribute is used by records, profiles or forms. Archive it instead of deleting it.",
        )
    db.delete(a)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- option sets
@router.get("/option-sets", dependencies=VIEW)
def list_option_sets(db: Session = Depends(get_db)):
    rows = db.scalars(select(OptionSet).options(selectinload(OptionSet.options)).order_by(OptionSet.code))
    return [option_set_out(s) for s in rows]


@router.post("/option-sets", status_code=status.HTTP_201_CREATED, dependencies=SETUP)
def create_option_set(payload: OptionSetIn, db: Session = Depends(get_db)):
    if _code_taken(db, OptionSet, payload.code):
        raise HTTPException(status.HTTP_409_CONFLICT, "An option set with this code already exists.")
    s = OptionSet(code=payload.code, name=payload.name)
    s.options = [Option(code=o.code, label=o.label, is_active=o.is_active, sort_order=i) for i, o in enumerate(payload.options)]
    db.add(s)
    db.commit()
    return option_set_out(_option_set(db, s.id))


@router.get("/option-sets/{set_id}", dependencies=VIEW)
def get_option_set(set_id: int, db: Session = Depends(get_db)):
    return option_set_out(_option_set(db, set_id))


@router.put("/option-sets/{set_id}", dependencies=SETUP)
def update_option_set(set_id: int, payload: OptionSetIn, db: Session = Depends(get_db)):
    s = _option_set(db, set_id)
    if _code_taken(db, OptionSet, payload.code, exclude_id=s.id):
        raise HTTPException(status.HTTP_409_CONFLICT, "An option set with this code already exists.")
    existing = {o.id: o for o in s.options}
    by_code = {o.code: o for o in s.options}
    kept: list[Option] = []
    for i, o in enumerate(payload.options):
        current = existing.get(o.id) if o.id is not None else by_code.get(o.code)
        if current is not None and current.code != o.code and option_in_use(db, s.id, current.code):
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                f"Option “{current.code}” is used by records, so its code cannot change. Change its label instead.",
            )
        if current is None:
            current = Option(code=o.code)
        current.code, current.label, current.is_active, current.sort_order = o.code, o.label, o.is_active, i
        kept.append(current)
    for removed in [o for o in s.options if o not in kept]:
        if option_in_use(db, s.id, removed.code):
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                f"Option “{removed.code}” is used by records. Deactivate it instead of removing it.",
            )
    s.code, s.name = payload.code, payload.name
    s.options = kept
    db.commit()
    return option_set_out(_option_set(db, s.id))


@router.delete("/option-sets/{set_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=SETUP)
def delete_option_set(set_id: int, db: Session = Depends(get_db)):
    s = _option_set(db, set_id)
    if db.scalar(select(exists().where(Attribute.option_set_id == s.id))):
        raise HTTPException(status.HTTP_409_CONFLICT, "Attributes use this option set. Change them first.")
    db.delete(s)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- person types and profiles
def person_type_out(db: Session, t: PersonType) -> dict:
    count = db.scalar(select(func.count(Person.id)).where(Person.person_type_id == t.id)) or 0
    return {"id": t.id, "code": t.code, "name": t.name or {}, "icon": t.icon, "sort_order": t.sort_order, "person_count": count}


def profile_out(db: Session, person_type_id: int) -> list[dict]:
    return [
        {
            "attribute_id": i.attribute_id,
            "required": i.required,
            "unique": i.unique,
            "show_in_list": i.show_in_list,
            "searchable": i.searchable,
            "is_title": i.is_title,
            "attribute": attribute_out(db, i.attribute, with_usage=False),
        }
        for i in profile_items(db, person_type_id)
    ]


def _person_type(db: Session, person_type_id: int) -> PersonType:
    t = db.get(PersonType, person_type_id)
    if t is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Person type not found.")
    return t


def _usable_attributes(db: Session, ids: list[int], already: set[int] = frozenset()) -> dict[int, Attribute]:
    """The attributes by id. An archived one may stay where it already is (`already`), not be added."""
    found = {a.id: a for a in db.scalars(select(Attribute).where(Attribute.id.in_(ids)))}
    for i in ids:
        if i not in found:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown attribute.")
        if found[i].is_archived and i not in already:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"“{found[i].code}” is archived. Restore it first.")
    return found


@router.get("/person-types", dependencies=VIEW)
def list_person_types(db: Session = Depends(get_db)):
    rows = db.scalars(select(PersonType).order_by(PersonType.sort_order, PersonType.id))
    return [person_type_out(db, t) for t in rows]


@router.post("/person-types", status_code=status.HTTP_201_CREATED, dependencies=SETUP)
def create_person_type(payload: PersonTypeIn, db: Session = Depends(get_db)):
    if _code_taken(db, PersonType, payload.code):
        raise HTTPException(status.HTTP_409_CONFLICT, "A person type with this code already exists.")
    last = db.scalar(select(func.max(PersonType.sort_order))) or 0
    t = PersonType(**payload.model_dump(), sort_order=last + 1)
    db.add(t)
    db.commit()
    return person_type_out(db, t)


@router.put("/person-types/{person_type_id}", dependencies=SETUP)
def update_person_type(person_type_id: int, payload: PersonTypeIn, db: Session = Depends(get_db)):
    t = _person_type(db, person_type_id)
    if _code_taken(db, PersonType, payload.code, exclude_id=t.id):
        raise HTTPException(status.HTTP_409_CONFLICT, "A person type with this code already exists.")
    for k, v in payload.model_dump().items():
        setattr(t, k, v)
    db.commit()
    return person_type_out(db, t)


@router.delete("/person-types/{person_type_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=SETUP)
def delete_person_type(person_type_id: int, db: Session = Depends(get_db)):
    t = _person_type(db, person_type_id)
    if db.scalar(select(exists().where(Person.person_type_id == t.id))):
        raise HTTPException(status.HTTP_409_CONFLICT, "There are records of this type. Delete or move them first.")
    if db.scalar(select(exists().where(Dataset.person_type_id == t.id))):
        raise HTTPException(status.HTTP_409_CONFLICT, "Forms belong to this type. Delete those forms first.")
    db.delete(t)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/person-types/{person_type_id}/profile", dependencies=VIEW)
def get_profile(person_type_id: int, db: Session = Depends(get_db)):
    _person_type(db, person_type_id)
    return profile_out(db, person_type_id)


@router.put("/person-types/{person_type_id}/profile", dependencies=SETUP)
def update_profile(person_type_id: int, payload: list[ProfileItemIn], db: Session = Depends(get_db)):
    t = _person_type(db, person_type_id)
    ids = [p.attribute_id for p in payload]
    if len(ids) != len(set(ids)):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Each attribute can appear only once in the profile.")
    existing = {item.attribute_id: item for item in t.profile}
    found = _usable_attributes(db, ids, already=set(existing))
    for p in payload:
        if p.unique and found[p.attribute_id].value_type in ("multi_option", "yes_no", "long_text"):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"“{found[p.attribute_id].code}” cannot be unique.")
    was_unique = {aid for aid, item in existing.items() if item.unique}
    now_unique = {p.attribute_id for p in payload if p.unique}
    # Switched off or removed: the values no longer need to be unique.
    if was_unique - now_unique:
        db.execute(delete(UniqueValue).where(UniqueValue.person_type_id == t.id, UniqueValue.attribute_id.in_(was_unique - now_unique)))
    # Switched on: the values people already have must be unique too, and are kept unique from now on.
    for aid in now_unique - was_unique:
        _start_unique(db, t, found[aid])
    # Update the rows in place: replacing them would insert the new rows before deleting the old
    # ones and break the one-row-per-attribute constraint.
    items = []
    for i, p in enumerate(payload):
        item = existing.get(p.attribute_id) or PersonTypeAttribute(attribute_id=p.attribute_id)
        for k, v in p.model_dump(exclude={"attribute_id"}).items():
            setattr(item, k, v)
        item.sort_order = i
        items.append(item)
    t.profile = items
    db.commit()
    return profile_out(db, t.id)


def _start_unique(db: Session, t: PersonType, a: Attribute) -> None:
    """Record the keys of the values people of this type already have; refuse if two share one."""
    spec, keys = spec_for(db, a), {}
    for person_id, values in db.execute(select(Person.id, Person.values).where(Person.person_type_id == t.id)):
        value = (values or {}).get(str(a.id))
        if value in (None, "", []):
            continue
        key = unique_key(spec, value)
        if key in keys:
            name = (a.name or {}).get("en") or a.code
            raise HTTPException(status.HTTP_409_CONFLICT, f"Some records share the same “{name}”. Make the values different first, then switch Unique on.")
        keys[key] = person_id
    db.execute(delete(UniqueValue).where(UniqueValue.person_type_id == t.id, UniqueValue.attribute_id == a.id))
    db.add_all(UniqueValue(attribute_id=a.id, person_type_id=t.id, value_key=k, person_id=pid) for k, pid in keys.items())


# ---------------------------------------------------------------- forms (datasets)
def _dataset(db: Session, dataset_id: int) -> Dataset:
    d = db.scalar(
        select(Dataset)
        .where(Dataset.id == dataset_id)
        .options(selectinload(Dataset.sections).selectinload(DatasetSection.fields).selectinload(DatasetField.attribute))
    )
    if d is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Form not found.")
    return d


def dataset_out(db: Session, d: Dataset) -> dict:
    entries = db.scalar(select(func.count(Entry.id)).where(Entry.dataset_id == d.id)) or 0
    return {
        "id": d.id,
        "code": d.code,
        "name": d.name or {},
        "description": d.description or {},
        "person_type_id": d.person_type_id,
        "repeat": d.repeat,
        "is_active": d.is_active,
        "entry_count": entries,
        "sections": [
            {
                "id": s.id,
                "title": s.title or {},
                "fields": [
                    {"id": f.id, "attribute_id": f.attribute_id, "required": f.required, "help": f.help or {}, "attribute": attribute_out(db, f.attribute, with_usage=False)}
                    for f in s.fields
                ],
            }
            for s in d.sections
        ],
    }


def _apply_dataset(db: Session, d: Dataset, payload: DatasetIn) -> None:
    _person_type(db, payload.person_type_id)
    already = {f.attribute_id for s in d.sections for f in s.fields} if d.id else set()
    _usable_attributes(db, [f.attribute_id for s in payload.sections for f in s.fields], already=already)
    d.code, d.name, d.description = payload.code, payload.name, payload.description
    d.person_type_id, d.repeat, d.is_active = payload.person_type_id, payload.repeat, payload.is_active
    d.sections = [
        DatasetSection(
            title=s.title,
            sort_order=i,
            fields=[DatasetField(attribute_id=f.attribute_id, required=f.required, help=f.help, sort_order=j) for j, f in enumerate(s.fields)],
        )
        for i, s in enumerate(payload.sections)
    ]


@router.get("/datasets", dependencies=VIEW)
def list_datasets(db: Session = Depends(get_db)):
    ids = db.scalars(select(Dataset.id).order_by(Dataset.person_type_id, Dataset.code)).all()
    return [dataset_out(db, _dataset(db, i)) for i in ids]


@router.post("/datasets", status_code=status.HTTP_201_CREATED, dependencies=SETUP)
def create_dataset(payload: DatasetIn, db: Session = Depends(get_db)):
    if _code_taken(db, Dataset, payload.code):
        raise HTTPException(status.HTTP_409_CONFLICT, "A form with this code already exists.")
    d = Dataset()
    _apply_dataset(db, d, payload)
    db.add(d)
    db.commit()
    return dataset_out(db, _dataset(db, d.id))


@router.get("/datasets/{dataset_id}", dependencies=VIEW)
def get_dataset(dataset_id: int, db: Session = Depends(get_db)):
    return dataset_out(db, _dataset(db, dataset_id))


@router.put("/datasets/{dataset_id}", dependencies=SETUP)
def update_dataset(dataset_id: int, payload: DatasetIn, db: Session = Depends(get_db)):
    d = _dataset(db, dataset_id)
    if _code_taken(db, Dataset, payload.code, exclude_id=d.id):
        raise HTTPException(status.HTTP_409_CONFLICT, "A form with this code already exists.")
    has_entries = db.scalar(select(exists().where(Entry.dataset_id == d.id)))
    if has_entries and payload.person_type_id != d.person_type_id:
        raise HTTPException(status.HTTP_409_CONFLICT, "This form already has entries, so it cannot move to another person type.")
    _apply_dataset(db, d, payload)
    db.commit()
    return dataset_out(db, _dataset(db, d.id))


@router.delete("/datasets/{dataset_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=SETUP)
def delete_dataset(dataset_id: int, db: Session = Depends(get_db)):
    d = _dataset(db, dataset_id)
    if db.scalar(select(exists().where(Entry.dataset_id == d.id))):
        raise HTTPException(status.HTTP_409_CONFLICT, "This form has entries. Turn the form off instead.")
    db.delete(d)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
