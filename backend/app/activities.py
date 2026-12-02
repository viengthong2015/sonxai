"""School activities: rules shared by the admin and public APIs.

An activity has a title, date, category, summary, story and photos/videos (ActivityItem).
Slugs (web addresses) are made from the English title; an activity can only be published once
staff confirm parents agreed to the photos being published.
"""
import re
import unicodedata
from urllib.parse import parse_qs, urlsplit, urlunsplit
from datetime import date, datetime, timezone
from typing import Any

from sqlalchemy import and_, or_, select, update
from sqlalchemy.orm import Session

from .models import Activity, ActivityCategory, ActivityItem, StoredImage

LAYOUTS = ("gallery", "story", "highlight", "slideshow")
CONSENT_ERROR = "Tick “Parents agreed to these photos being published” before publishing."

CATEGORY_SEED = [
    ("Classroom learning", "brand", "fa-solid fa-chalkboard-user"),
    ("Arts & culture", "rose", "fa-solid fa-palette"),
    ("Sports", "emerald", "fa-solid fa-futbol"),
    ("Ceremonies & events", "amber", "fa-solid fa-award"),
    ("Field trips", "teal", "fa-solid fa-bus"),
    ("Teachers", "violet", "fa-solid fa-person-chalkboard"),
]


VIDEO_ERROR = "Paste a YouTube or Facebook video link."
_YOUTUBE_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com"}
_FACEBOOK_HOSTS = {"facebook.com", "www.facebook.com", "m.facebook.com", "fb.watch"}
_YOUTUBE_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")


def parse_video_url(url: str) -> tuple[str, str]:
    """("youtube", video id) or ("facebook", video URL). Anything else raises ValueError."""
    raw = (url or "").strip()
    parts = urlsplit(raw)
    host = (parts.hostname or "").lower()
    if parts.scheme != "https" or len(raw) > 300 or parts.username or parts.port:
        raise ValueError(VIDEO_ERROR)
    segments = [s for s in parts.path.split("/") if s]
    if host in _YOUTUBE_HOSTS or host == "youtu.be":
        video_id = None
        if host == "youtu.be":
            video_id = segments[0] if segments else None
        elif parts.path == "/watch":
            video_id = parse_qs(parts.query).get("v", [None])[0]
        elif len(segments) >= 2 and segments[0] in ("shorts", "embed", "live"):
            video_id = segments[1]
        if video_id and _YOUTUBE_ID.match(video_id):
            return "youtube", video_id
        raise ValueError(VIDEO_ERROR)
    if host in _FACEBOOK_HOSTS:
        is_video = (
            (host == "fb.watch" and segments)
            or "videos" in segments
            or (segments[:1] == ["reel"] and len(segments) >= 2)
            or (parts.path.rstrip("/") == "/watch" and parse_qs(parts.query).get("v"))
        )
        if is_video:
            query = parts.query if parts.path.rstrip("/") == "/watch" else ""
            return "facebook", urlunsplit(("https", host, parts.path, query, ""))
    raise ValueError(VIDEO_ERROR)


def seed_categories(db: Session) -> None:
    """Create the starting categories once, when there are none."""
    if db.scalar(select(ActivityCategory.id).limit(1)) is not None:
        return
    for i, (name, color, icon) in enumerate(CATEGORY_SEED):
        db.add(ActivityCategory(name={"en": name}, color=color, icon=icon, sort_order=i))
    db.commit()


def _slug_base(title_en: str) -> str:
    ascii_title = unicodedata.normalize("NFKD", title_en).encode("ascii", "ignore").decode()
    base = re.sub(r"[^a-z0-9]+", "-", ascii_title.lower()).strip("-")[:80].strip("-")
    return base or "activity"


def make_slug(db: Session, title_en: str, exclude_id: int | None = None) -> str:
    """A unique web address from the English title: "sports-day", "sports-day-2", …"""
    base = _slug_base(title_en)
    query = select(Activity.slug).where(Activity.slug.like(f"{base}%"))
    if exclude_id is not None:
        query = query.where(Activity.id != exclude_id)
    taken = set(db.scalars(query))
    if base not in taken:
        return base
    n = 2
    while f"{base}-{n}" in taken:
        n += 1
    return f"{base}-{n}"


def publish_error(a: Activity) -> str | None:
    return CONSENT_ERROR if a.is_published and not a.consent_confirmed else None


def mark_published(a: Activity, was_published: bool) -> None:
    if a.is_published and not was_published:
        a.published_at = datetime.now(timezone.utc)


def delete_activity(db: Session, a: Activity) -> None:
    """Delete an activity with its items and their stored photos."""
    image_ids = [i.image_id for i in a.items if i.image_id]
    db.delete(a)
    db.flush()
    for image_id in image_ids:
        image = db.get(StoredImage, image_id)
        if image is not None:
            db.delete(image)


def delete_category(db: Session, c: ActivityCategory) -> None:
    """Activities in the category keep their photos and become uncategorised."""
    db.execute(update(Activity).where(Activity.category_id == c.id).values(category_id=None))
    db.delete(c)


# ---------------------------------------------------------------- JSON shapes
def category_out(c: ActivityCategory) -> dict[str, Any]:
    return {"id": c.id, "name": c.name or {}, "color": c.color, "icon": c.icon, "sort_order": c.sort_order}


def item_out(i: ActivityItem) -> dict[str, Any]:
    image = {"id": i.image.id, "width": i.image.width, "height": i.image.height} if i.image else None
    video = None
    if i.kind == "video":
        video = {"provider": i.video_provider, "ref": i.video_ref, "thumb_url": video_thumb_url(i)}
    return {"id": i.id, "kind": i.kind, "sort_order": i.sort_order, "caption": i.caption or {}, "alt": i.alt or {}, "image": image, "video": video}


def video_thumb_url(i: ActivityItem) -> str | None:
    if i.image_id:
        return f"/api/public/images/{i.image_id}/thumb"
    if i.video_provider == "youtube" and i.video_ref:
        return f"https://i.ytimg.com/vi/{i.video_ref}/hqdefault.jpg"
    return None


def cover_item(a: Activity) -> ActivityItem | None:
    """The item marked as cover, else the first photo, else any item with a picture."""
    with_picture = [i for i in a.items if i.image_id]
    chosen = next((i for i in with_picture if i.id == a.cover_item_id), None)
    if chosen is None:
        chosen = next((i for i in with_picture if i.kind == "photo"), None) or (with_picture[0] if with_picture else None)
    return chosen


def admin_out(a: Activity, with_items: bool = True) -> dict[str, Any]:
    cover = cover_item(a)
    out = {
        "id": a.id,
        "slug": a.slug,
        "title": a.title or {},
        "summary": a.summary or {},
        "story_html": a.story or {},
        "activity_date": a.activity_date.isoformat(),
        "category_id": a.category_id,
        "layout": a.layout,
        "cover_item_id": a.cover_item_id,
        "cover_image_id": cover.image_id if cover else None,
        "is_published": a.is_published,
        "consent_confirmed": a.consent_confirmed,
        "published_at": a.published_at.isoformat() if a.published_at else None,
        "updated_at": a.updated_at.isoformat() if a.updated_at else None,
        "photo_count": sum(1 for i in a.items if i.kind == "photo"),
        "video_count": sum(1 for i in a.items if i.kind == "video"),
    }
    if with_items:
        out["items"] = [item_out(i) for i in a.items]
    return out


# ---------------------------------------------------------------- public shapes
def school_year(d: date) -> int:
    """The start year of the Lao school year (1 September – 31 August) that d falls in."""
    return d.year if d.month >= 9 else d.year - 1


def school_year_range(start_year: int) -> tuple[date, date]:
    return date(start_year, 9, 1), date(start_year + 1, 8, 31)


def card_out(a: Activity) -> dict[str, Any]:
    cover = cover_item(a)
    image = cover.image if cover else None
    return {
        "slug": a.slug,
        "title": a.title or {},
        "summary": a.summary or {},
        "date": a.activity_date.isoformat(),
        "category": category_out(a.category) if a.category else None,
        "cover": {"id": image.id, "width": image.width, "height": image.height} if image else None,
        "photo_count": sum(1 for i in a.items if i.kind == "photo"),
        "video_count": sum(1 for i in a.items if i.kind == "video"),
    }


def _neighbour(db: Session, a: Activity, newer: bool) -> dict[str, Any] | None:
    if newer:
        cond = or_(Activity.activity_date > a.activity_date, and_(Activity.activity_date == a.activity_date, Activity.id > a.id))
        order = (Activity.activity_date.asc(), Activity.id.asc())
    else:
        cond = or_(Activity.activity_date < a.activity_date, and_(Activity.activity_date == a.activity_date, Activity.id < a.id))
        order = (Activity.activity_date.desc(), Activity.id.desc())
    other = db.scalar(select(Activity).where(Activity.is_published.is_(True), cond).order_by(*order).limit(1))
    return {"slug": other.slug, "title": other.title or {}} if other else None


def detail_out(db: Session, a: Activity) -> dict[str, Any]:
    return {
        **card_out(a),
        "story_html": a.story or {},
        "layout": a.layout,
        "items": [item_out(i) for i in a.items],
        "newer": _neighbour(db, a, newer=True),
        "older": _neighbour(db, a, newer=False),
    }
