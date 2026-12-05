"""Tables of the records feature (design §4).

The *structure* (attributes, option sets, person types, forms) is ordinary tables; the *data*
(persons, entries) keeps its values in one JSONB column keyed by attribute id, so adding or
removing attributes never changes the schema. Uniqueness and history live in helper tables.
"""
from datetime import date, datetime
from typing import Any

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..database import Base
from ..models import TimestampMixin


class OptionSet(TimestampMixin, Base):
    __tablename__ = "rec_option_sets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    code: Mapped[str] = mapped_column(String(50), unique=True, nullable=False)
    name: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    options: Mapped[list["Option"]] = relationship(
        back_populates="option_set", order_by="(Option.sort_order, Option.id)", cascade="all, delete-orphan"
    )


class Option(Base):
    __tablename__ = "rec_options"
    __table_args__ = (UniqueConstraint("option_set_id", "code"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    option_set_id: Mapped[int] = mapped_column(ForeignKey("rec_option_sets.id", ondelete="CASCADE"), index=True, nullable=False)
    code: Mapped[str] = mapped_column(String(50), nullable=False)
    label: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    option_set: Mapped[OptionSet] = relationship(back_populates="options")


class Attribute(TimestampMixin, Base):
    """One piece of information that can be collected, with its type and rules."""

    __tablename__ = "rec_attributes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    code: Mapped[str] = mapped_column(String(50), unique=True, nullable=False)
    name: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    description: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    value_type: Mapped[str] = mapped_column(String(20), nullable=False)
    option_set_id: Mapped[int | None] = mapped_column(ForeignKey("rec_option_sets.id", ondelete="RESTRICT"), nullable=True)
    rules: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    option_set: Mapped[OptionSet | None] = relationship()


class PersonType(Base):
    """Student, Teacher, … — the kinds of people in the registry."""

    __tablename__ = "rec_person_types"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    code: Mapped[str] = mapped_column(String(50), unique=True, nullable=False)
    name: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    icon: Mapped[str] = mapped_column(String(60), default="fa-solid fa-user", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    profile: Mapped[list["PersonTypeAttribute"]] = relationship(
        order_by="(PersonTypeAttribute.sort_order, PersonTypeAttribute.id)", cascade="all, delete-orphan"
    )


class PersonTypeAttribute(Base):
    """One attribute of a person type's profile, with how it behaves there."""

    __tablename__ = "rec_person_type_attributes"
    __table_args__ = (UniqueConstraint("person_type_id", "attribute_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    person_type_id: Mapped[int] = mapped_column(ForeignKey("rec_person_types.id", ondelete="CASCADE"), index=True, nullable=False)
    attribute_id: Mapped[int] = mapped_column(ForeignKey("rec_attributes.id", ondelete="RESTRICT"), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    required: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    unique: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    show_in_list: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    searchable: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_title: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    attribute: Mapped[Attribute] = relationship()


class Dataset(TimestampMixin, Base):
    """A form filled in for a person: once (Registration) or many times (Health check)."""

    __tablename__ = "rec_datasets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    code: Mapped[str] = mapped_column(String(50), unique=True, nullable=False)
    name: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    description: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    person_type_id: Mapped[int] = mapped_column(ForeignKey("rec_person_types.id", ondelete="RESTRICT"), index=True, nullable=False)
    repeat: Mapped[str] = mapped_column(String(10), default="once", nullable=False)  # once | many
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    sections: Mapped[list["DatasetSection"]] = relationship(
        order_by="(DatasetSection.sort_order, DatasetSection.id)", cascade="all, delete-orphan"
    )


class DatasetSection(Base):
    __tablename__ = "rec_dataset_sections"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    dataset_id: Mapped[int] = mapped_column(ForeignKey("rec_datasets.id", ondelete="CASCADE"), index=True, nullable=False)
    title: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    fields: Mapped[list["DatasetField"]] = relationship(
        order_by="(DatasetField.sort_order, DatasetField.id)", cascade="all, delete-orphan"
    )


class DatasetField(Base):
    __tablename__ = "rec_dataset_fields"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    section_id: Mapped[int] = mapped_column(ForeignKey("rec_dataset_sections.id", ondelete="CASCADE"), index=True, nullable=False)
    attribute_id: Mapped[int] = mapped_column(ForeignKey("rec_attributes.id", ondelete="RESTRICT"), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    required: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    help: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    attribute: Mapped[Attribute] = relationship()


class Person(Base):
    """One student, teacher, … Profile values keyed by attribute id."""

    __tablename__ = "rec_persons"
    __table_args__ = (
        Index("ix_rec_persons_type_archived", "person_type_id", "is_archived"),
        Index("ix_rec_persons_values", "values", postgresql_using="gin", postgresql_ops={"values": "jsonb_path_ops"}),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    person_type_id: Mapped[int] = mapped_column(ForeignKey("rec_person_types.id", ondelete="RESTRICT"), nullable=False)
    values: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    updated_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class Entry(Base):
    """One filled-in form for a person. Values keyed by attribute id, as on that date."""

    __tablename__ = "rec_entries"
    __table_args__ = (
        Index("ix_rec_entries_person_dataset_date", "person_id", "dataset_id", "entry_date"),
        Index("ix_rec_entries_values", "values", postgresql_using="gin", postgresql_ops={"values": "jsonb_path_ops"}),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    person_id: Mapped[int] = mapped_column(ForeignKey("rec_persons.id", ondelete="CASCADE"), nullable=False)
    dataset_id: Mapped[int] = mapped_column(ForeignKey("rec_datasets.id", ondelete="RESTRICT"), index=True, nullable=False)
    entry_date: Mapped[date] = mapped_column(Date, nullable=False)
    values: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    updated_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class UniqueValue(Base):
    """Database-enforced uniqueness of profile values marked *unique* (e.g. Student ID)."""

    __tablename__ = "rec_unique_values"
    __table_args__ = (UniqueConstraint("attribute_id", "person_type_id", "value_key", name="uq_rec_unique_value"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    attribute_id: Mapped[int] = mapped_column(ForeignKey("rec_attributes.id", ondelete="CASCADE"), nullable=False)
    person_type_id: Mapped[int] = mapped_column(ForeignKey("rec_person_types.id", ondelete="CASCADE"), nullable=False)
    value_key: Mapped[str] = mapped_column(String(300), nullable=False)
    person_id: Mapped[int] = mapped_column(ForeignKey("rec_persons.id", ondelete="CASCADE"), index=True, nullable=False)


class RecordHistory(Base):
    """Who changed what and when. After a permanent delete only action, user and time remain."""

    __tablename__ = "rec_history"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(10), nullable=False)  # person | entry
    record_id: Mapped[int] = mapped_column(Integer, nullable=False)
    person_id: Mapped[int | None] = mapped_column(Integer, index=True)  # no FK: kept after delete
    action: Mapped[str] = mapped_column(String(10), nullable=False)
    changes: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    note: Mapped[str] = mapped_column(Text, default="", nullable=False)
