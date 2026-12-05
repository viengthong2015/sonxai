"""Reading the configured structure: which attributes a profile or form has, and their rules."""
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from .models import Attribute, Dataset, DatasetSection, Option, PersonType, PersonTypeAttribute
from .validation import OPTION_TYPES, AttributeSpec

PERSON_TYPE_SEED = [
    ("student", "Student", "fa-solid fa-user-graduate"),
    ("teacher", "Teacher", "fa-solid fa-person-chalkboard"),
]


def seed_person_types(db: Session) -> None:
    """Create Student and Teacher once, when there are no person types."""
    if db.scalar(select(PersonType.id).limit(1)) is not None:
        return
    for i, (code, name, icon) in enumerate(PERSON_TYPE_SEED):
        db.add(PersonType(code=code, name={"en": name}, icon=icon, sort_order=i))
    db.commit()


def spec_for(db: Session, a: Attribute) -> AttributeSpec:
    codes = active = None
    if a.value_type in OPTION_TYPES and a.option_set_id is not None:
        options = db.scalars(select(Option).where(Option.option_set_id == a.option_set_id)).all()
        codes = {o.code for o in options}
        active = {o.code for o in options if o.is_active}
    return AttributeSpec(id=a.id, value_type=a.value_type, rules=a.rules or {}, option_codes=codes, active_option_codes=active)


def profile_items(db: Session, person_type_id: int) -> list[PersonTypeAttribute]:
    return db.scalars(
        select(PersonTypeAttribute)
        .where(PersonTypeAttribute.person_type_id == person_type_id)
        .options(selectinload(PersonTypeAttribute.attribute))
        .order_by(PersonTypeAttribute.sort_order, PersonTypeAttribute.id)
    ).all()


def profile_specs(db: Session, person_type_id: int) -> tuple[dict[str, AttributeSpec], set[str], set[str]]:
    """(specs in profile order, required attribute ids, unique attribute ids) — ids as strings.

    Archived attributes are left out: they are not shown, checked or required, and the values
    people already have for them are kept as hidden values (spec: archiving hides, values stay).
    """
    specs: dict[str, AttributeSpec] = {}
    required: set[str] = set()
    unique: set[str] = set()
    for item in profile_items(db, person_type_id):
        if item.attribute.is_archived:
            continue
        key = str(item.attribute_id)
        specs[key] = spec_for(db, item.attribute)
        if item.required:
            required.add(key)
        if item.unique:
            unique.add(key)
    return specs, required, unique


def dataset_specs(db: Session, dataset_id: int) -> tuple[dict[str, AttributeSpec], set[str]]:
    """(specs in form order, required attribute ids) — ids as strings. Archived attributes are left out."""
    d = db.scalar(
        select(Dataset)
        .where(Dataset.id == dataset_id)
        .options(selectinload(Dataset.sections).selectinload(DatasetSection.fields))
    )
    specs: dict[str, AttributeSpec] = {}
    required: set[str] = set()
    if d is None:
        return specs, required
    for section in d.sections:
        for f in section.fields:
            if f.attribute.is_archived:
                continue
            key = str(f.attribute_id)
            specs[key] = spec_for(db, f.attribute)
            if f.required:
                required.add(key)
    return specs, required


def labels_for(db: Session, attribute_ids) -> dict[str, dict[str, str]]:
    """Option code → English label, per attribute id (for display and export)."""
    ids = [int(i) for i in attribute_ids]
    if not ids:
        return {}
    out: dict[str, dict[str, str]] = {}
    attrs = db.scalars(select(Attribute).where(Attribute.id.in_(ids), Attribute.option_set_id.is_not(None))).all()
    for a in attrs:
        options = db.scalars(select(Option).where(Option.option_set_id == a.option_set_id)).all()
        out[str(a.id)] = {o.code: (o.label or {}).get("en") or o.code for o in options}
    return out
