from datetime import date, datetime
from typing import Any

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Index, Integer, LargeBinary, SmallInteger, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class Role(TimestampMixin, Base):
    """What a group of users may do: a list of permission codes such as "pages.edit" (see access.py).

    The one system role (Administrator) may do everything and cannot be changed or deleted.
    """

    __tablename__ = "roles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    description: Mapped[str] = mapped_column(String(300), default="", nullable=False)
    is_system: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    permissions: Mapped[list[str]] = mapped_column(JSONB, default=list, nullable=False)


class User(TimestampMixin, Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    full_name: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Bumped on password change / forced logout to invalidate existing sessions.
    token_version: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # What the user may do. A user without a role may do nothing (accounts from before roles
    # existed get the Administrator role once, at startup: access.ensure_roles).
    role_id: Mapped[int | None] = mapped_column(ForeignKey("roles.id"), index=True)
    role: Mapped[Role | None] = relationship(lazy="joined")
    # The admin panel language the user chose (None: the browser's last choice, else English).
    language: Mapped[str | None] = mapped_column(String(16))


class Menu(TimestampMixin, Base):
    """A top-navigation entry. `page` menus own an ordered list of content blocks."""

    __tablename__ = "menus"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    slug: Mapped[str] = mapped_column(String(80), unique=True, index=True, nullable=False)
    label: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)  # {"en": ..., "lo": ...}
    menu_type: Mapped[str] = mapped_column(String(16), default="page", nullable=False)  # page|link
    url: Mapped[str | None] = mapped_column(String(500))
    open_in_new_tab: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_home: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_visible: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    show_in_nav: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    meta_description: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)

    blocks: Mapped[list["Block"]] = relationship(
        back_populates="menu",
        cascade="all, delete-orphan",
        order_by="(Block.sort_order, Block.id)",
        passive_deletes=True,
    )


class Block(TimestampMixin, Base):
    """A content section on a page (hero, cards, rich text, ...)."""

    __tablename__ = "blocks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    menu_id: Mapped[int] = mapped_column(
        ForeignKey("menus.id", ondelete="CASCADE"), index=True, nullable=False
    )
    block_type: Mapped[str] = mapped_column(String(32), nullable=False)
    data: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    is_visible: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    menu: Mapped[Menu] = relationship(back_populates="blocks")


class SiteSetting(Base):
    """Single-row table (id=1) holding global site settings as JSON."""

    __tablename__ = "site_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    data: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class Publication(Base):
    """An immutable snapshot of menus + blocks + settings. The newest one is the live site."""

    __tablename__ = "publications"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    snapshot: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    note: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    published_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    published_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True, nullable=False
    )

    published_by: Mapped[User | None] = relationship()


class Application(TimestampMixin, Base):
    """Admission requests submitted from the public website."""

    __tablename__ = "applications"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    parent_name: Mapped[str] = mapped_column(String(120), nullable=False)
    phone: Mapped[str] = mapped_column(String(40), nullable=False)
    child_name: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    grade: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    message: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="new", index=True, nullable=False)
    admin_notes: Mapped[str] = mapped_column(Text, default="", nullable=False)


class AdminTranslation(Base):
    """Translations of the admin panel's own wording, per language: {"Publish": "..."}.
    Only staff see these, so they take effect on save (no publishing step)."""

    __tablename__ = "admin_translations"

    lang: Mapped[str] = mapped_column(String(20), primary_key=True)
    strings: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class Media(Base):
    __tablename__ = "media"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    filename: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    original_name: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    content_type: Mapped[str] = mapped_column(String(50), nullable=False)
    size: Mapped[int] = mapped_column(Integer, nullable=False)
    # The image itself (see media_store.py). Empty only for files saved on disk by older versions
    # that are not copied yet. Loaded only when the image is served.
    data: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True, deferred=True)
    uploaded_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class LanguageFont(Base):
    """A font file uploaded for a language. Stored in the database so it survives redeploys.

    Rows are never changed after upload, so a font URL can be cached forever.
    """

    __tablename__ = "language_fonts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    original_name: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    content_type: Mapped[str] = mapped_column(String(40), nullable=False)
    # CSS @font-face format(): woff2, woff, truetype or opentype
    format: Mapped[str] = mapped_column(String(20), nullable=False)
    size: Mapped[int] = mapped_column(Integer, nullable=False)
    data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    uploaded_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class PageVisit(Base):
    """One page view of the public website (see visits.py). Holds no personal data:
    `visitor` is an anonymous code that changes every day."""

    __tablename__ = "page_visits"
    __table_args__ = (Index("ix_page_visits_day_hour", "day", "hour"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    day: Mapped[date] = mapped_column(Date, nullable=False)  # the school's local date
    hour: Mapped[int] = mapped_column(SmallInteger, nullable=False)  # local hour, 0-23
    visitor: Mapped[str] = mapped_column(String(32), nullable=False)
    path: Mapped[str] = mapped_column(String(200), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class StoredImage(Base):
    """A photo stored in the database as two WebP versions (see images.py)."""

    __tablename__ = "stored_images"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    content_type: Mapped[str] = mapped_column(String(40), nullable=False)
    width: Mapped[int] = mapped_column(Integer, nullable=False)  # of the large version
    height: Mapped[int] = mapped_column(Integer, nullable=False)
    # Deferred: listings and pages load many StoredImage rows but never need the bytes.
    large: Mapped[bytes] = mapped_column(LargeBinary, nullable=False, deferred=True)
    thumb: Mapped[bytes] = mapped_column(LargeBinary, nullable=False, deferred=True)
    size: Mapped[int] = mapped_column(Integer, nullable=False)
    uploaded_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class ActivityCategory(Base):
    """A category of school activities (Sports, Field trips…), with a site accent colour."""

    __tablename__ = "activity_categories"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)  # localized
    color: Mapped[str] = mapped_column(String(20), default="brand", nullable=False)
    icon: Mapped[str] = mapped_column(String(60), default="fa-solid fa-star", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class Activity(TimestampMixin, Base):
    """A school activity: title, date, story, and its photos and videos (activity_items).

    Published one by one (not through the site-wide snapshot); edits to a published activity
    are live immediately.
    """

    __tablename__ = "activities"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    slug: Mapped[str] = mapped_column(String(120), unique=True, index=True, nullable=False)
    title: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    summary: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    story: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)  # HTML per language
    activity_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    category_id: Mapped[int | None] = mapped_column(
        ForeignKey("activity_categories.id", ondelete="SET NULL"), nullable=True
    )
    layout: Mapped[str] = mapped_column(String(20), default="gallery", nullable=False)
    cover_item_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_published: Mapped[bool] = mapped_column(Boolean, default=False, index=True, nullable=False)
    consent_confirmed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    category: Mapped["ActivityCategory | None"] = relationship()
    items: Mapped[list["ActivityItem"]] = relationship(
        back_populates="activity",
        order_by="(ActivityItem.sort_order, ActivityItem.id)",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class ActivityItem(Base):
    """One photo or video of an activity, with its own caption/short story."""

    __tablename__ = "activity_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    activity_id: Mapped[int] = mapped_column(
        ForeignKey("activities.id", ondelete="CASCADE"), index=True, nullable=False
    )
    kind: Mapped[str] = mapped_column(String(10), nullable=False)  # photo | video
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    caption: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    alt: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    # The photo, or a video's uploaded thumbnail (Facebook videos have none of their own).
    image_id: Mapped[int | None] = mapped_column(
        ForeignKey("stored_images.id", ondelete="SET NULL"), nullable=True
    )
    video_provider: Mapped[str | None] = mapped_column(String(20))  # youtube | facebook
    video_ref: Mapped[str | None] = mapped_column(String(300))  # YouTube id or Facebook URL

    activity: Mapped[Activity] = relationship(back_populates="items")
    image: Mapped["StoredImage | None"] = relationship()
