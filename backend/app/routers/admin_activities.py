"""Admin API for school activities and their categories (permissions: activities.*, access.py).

Adding, changing or removing the photos and videos of an activity counts as editing it.
"""
from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..activities import (
    admin_out,
    category_out,
    delete_activity,
    delete_category,
    detail_out,
    make_slug,
    item_out,
    mark_published,
    parse_video_url,
    publish_error,
)
from ..access import ensure_edit_or_translation, language_codes, require
from ..database import get_db
from ..deps import get_current_user
from ..config import settings
from ..images import ImageError, store_image
from ..models import Activity, ActivityCategory, ActivityItem, StoredImage, User
from ..schemas import ActivityCategoryIn, ActivityCreate, ActivityItemUpdate, ActivityUpdate, IdsIn, VideoIn
from ..services import effective_settings, get_settings_row
from ..visits import local_now

router = APIRouter(prefix="/api/admin", tags=["admin: activities"], dependencies=[Depends(get_current_user)])


def _activity(db: Session, activity_id: int) -> Activity:
    a = db.scalar(
        select(Activity)
        .where(Activity.id == activity_id)
        .options(selectinload(Activity.items).selectinload(ActivityItem.image))
    )
    if a is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Activity not found.")
    return a


def _category(db: Session, category_id: int) -> ActivityCategory:
    c = db.get(ActivityCategory, category_id)
    if c is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Category not found.")
    return c


def _check_category(db: Session, category_id: int | None) -> None:
    if category_id is not None and db.get(ActivityCategory, category_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown category.")


def _codes(db: Session) -> set[str]:
    """The website's language codes, for telling translations apart from other changes."""
    return language_codes(effective_settings(get_settings_row(db).data))


# ---------------------------------------------------------------- categories
@router.get("/activity-categories", dependencies=[Depends(require("activities.view", "translations.view"))])
def list_categories(db: Session = Depends(get_db)):
    rows = db.scalars(select(ActivityCategory).order_by(ActivityCategory.sort_order, ActivityCategory.id))
    return [category_out(c) for c in rows]


@router.post("/activity-categories", status_code=status.HTTP_201_CREATED, dependencies=[Depends(require("activities.create"))])
def create_category(payload: ActivityCategoryIn, db: Session = Depends(get_db)):
    last = db.scalar(select(ActivityCategory.sort_order).order_by(ActivityCategory.sort_order.desc()).limit(1))
    c = ActivityCategory(name=payload.name, color=payload.color, icon=payload.icon, sort_order=(last or 0) + 1)
    db.add(c)
    db.commit()
    return category_out(c)


@router.put("/activity-categories/{category_id}")
def update_category(
    category_id: int,
    payload: ActivityCategoryIn,
    user: User = Depends(require("activities.edit", "translations.edit")),
    db: Session = Depends(get_db),
):
    c = _category(db, category_id)
    ensure_edit_or_translation(user, "activities.edit", (c.name, c.color, c.icon), (payload.name, payload.color, payload.icon), _codes(db))
    c.name, c.color, c.icon = payload.name, payload.color, payload.icon
    db.commit()
    return category_out(c)


@router.delete("/activity-categories/{category_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(require("activities.delete"))])
def remove_category(category_id: int, db: Session = Depends(get_db)):
    delete_category(db, _category(db, category_id))
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/activity-categories/reorder", dependencies=[Depends(require("activities.edit"))])
def reorder_categories(payload: IdsIn, db: Session = Depends(get_db)):
    by_id = {c.id: c for c in db.scalars(select(ActivityCategory))}
    for i, cid in enumerate(payload.ids):
        if cid in by_id:
            by_id[cid].sort_order = i
    db.commit()
    return list_categories(db)


# ---------------------------------------------------------------- activities
@router.get("/activities", dependencies=[Depends(require("activities.view", "translations.view"))])
def list_activities(db: Session = Depends(get_db)):
    rows = db.scalars(
        select(Activity)
        .options(selectinload(Activity.items))
        .order_by(Activity.activity_date.desc(), Activity.id.desc())
    )
    return [admin_out(a, with_items=False) for a in rows]


@router.post("/activities", status_code=status.HTTP_201_CREATED, dependencies=[Depends(require("activities.create"))])
def create_activity(payload: ActivityCreate, db: Session = Depends(get_db)):
    _check_category(db, payload.category_id)
    a = Activity(
        slug=make_slug(db, payload.title["en"]),
        title=payload.title,
        summary={},
        story={},
        activity_date=payload.activity_date or local_now().date(),
        category_id=payload.category_id,
        layout="gallery",
    )
    db.add(a)
    db.commit()
    return admin_out(_activity(db, a.id))


@router.get("/activities/{activity_id}", dependencies=[Depends(require("activities.view", "translations.view"))])
def get_activity(activity_id: int, db: Session = Depends(get_db)):
    return admin_out(_activity(db, activity_id))


# Payload field -> Activity attribute, to see what a save would change.
_ACTIVITY_FIELDS = {
    "title": "title", "summary": "summary", "story_html": "story", "activity_date": "activity_date",
    "category_id": "category_id", "layout": "layout", "cover_item_id": "cover_item_id",
    "consent_confirmed": "consent_confirmed", "is_published": "is_published",
}


@router.put("/activities/{activity_id}")
def update_activity(
    activity_id: int,
    payload: ActivityUpdate,
    user: User = Depends(require("activities.edit", "translations.edit")),
    db: Session = Depends(get_db),
):
    a = _activity(db, activity_id)
    sent = payload.model_fields_set
    # Translators (Translations → Content) may change only the translations of the texts.
    ensure_edit_or_translation(
        user,
        "activities.edit",
        {k: getattr(a, _ACTIVITY_FIELDS[k]) for k in sent},
        {k: getattr(payload, k) for k in sent},
        _codes(db),
    )
    was_published = a.is_published
    if "category_id" in sent:
        _check_category(db, payload.category_id)
        a.category_id = payload.category_id
    if payload.title is not None:
        a.title = payload.title
        if a.published_at is None:  # the address follows the title until the activity is first published
            a.slug = make_slug(db, payload.title["en"], exclude_id=a.id)
    if payload.summary is not None:
        a.summary = payload.summary
    if payload.story_html is not None:
        a.story = payload.story_html
    if payload.activity_date is not None:
        a.activity_date = payload.activity_date
    if payload.layout is not None:
        a.layout = payload.layout
    if "cover_item_id" in sent:
        a.cover_item_id = payload.cover_item_id
    if payload.consent_confirmed is not None:
        a.consent_confirmed = payload.consent_confirmed
    if payload.is_published is not None:
        a.is_published = payload.is_published
    error = publish_error(a)
    if error:
        db.rollback()
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, error)
    mark_published(a, was_published)
    db.commit()
    return admin_out(_activity(db, a.id))


@router.delete("/activities/{activity_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(require("activities.delete"))])
def remove_activity(activity_id: int, db: Session = Depends(get_db)):
    delete_activity(db, _activity(db, activity_id))
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- photos and videos
def _item(db: Session, item_id: int) -> ActivityItem:
    i = db.get(ActivityItem, item_id)
    if i is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Photo or video not found.")
    return i


def _next_order(a: Activity) -> int:
    return max((i.sort_order for i in a.items), default=-1) + 1


def _read_photo(file: UploadFile, db: Session, user: User) -> StoredImage:
    max_bytes = settings.max_photo_mb * 1024 * 1024
    data = file.file.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, f"Photos must be {settings.max_photo_mb} MB or smaller.")
    try:
        return store_image(db, data, user.id)
    except ImageError as e:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, str(e)) from e


def _delete_image(db: Session, image_id: int | None) -> None:
    image = db.get(StoredImage, image_id) if image_id else None
    if image is not None:
        db.delete(image)


@router.post("/activities/{activity_id}/photos", status_code=status.HTTP_201_CREATED)
def upload_photo(
    activity_id: int,
    file: UploadFile = File(...),
    user: User = Depends(require("activities.edit")),
    db: Session = Depends(get_db),
):
    """One photo per request; the admin uploads several in parallel. A plain (sync) endpoint:
    FastAPI runs it in a worker thread, so resizing never blocks other visitors."""
    a = _activity(db, activity_id)
    image = _read_photo(file, db, user)
    item = ActivityItem(activity_id=a.id, kind="photo", sort_order=_next_order(a), caption={}, alt={}, image_id=image.id)
    db.add(item)
    db.commit()
    db.refresh(item)
    return item_out(item)


@router.post("/activities/{activity_id}/videos", status_code=status.HTTP_201_CREATED, dependencies=[Depends(require("activities.edit"))])
def add_video(activity_id: int, payload: VideoIn, db: Session = Depends(get_db)):
    a = _activity(db, activity_id)
    try:
        provider, ref = parse_video_url(payload.url)
    except ValueError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(e)) from e
    item = ActivityItem(
        activity_id=a.id, kind="video", sort_order=_next_order(a), caption={}, alt={}, video_provider=provider, video_ref=ref
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return item_out(item)


@router.put("/activity-items/{item_id}")
def update_item(
    item_id: int,
    payload: ActivityItemUpdate,
    user: User = Depends(require("activities.edit", "translations.edit")),
    db: Session = Depends(get_db),
):
    item = _item(db, item_id)
    sent = [k for k in ("caption", "alt") if getattr(payload, k) is not None]
    ensure_edit_or_translation(
        user, "activities.edit", {k: getattr(item, k) for k in sent}, {k: getattr(payload, k) for k in sent}, _codes(db)
    )
    if payload.caption is not None:
        item.caption = payload.caption
    if payload.alt is not None:
        item.alt = payload.alt
    db.commit()
    return item_out(item)


@router.put("/activity-items/{item_id}/thumbnail")
def set_video_thumbnail(
    item_id: int,
    file: UploadFile = File(...),
    user: User = Depends(require("activities.edit")),
    db: Session = Depends(get_db),
):
    """A picture for a video that has none of its own (Facebook videos)."""
    item = _item(db, item_id)
    if item.kind != "video":
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Only videos take a separate thumbnail.")
    image = _read_photo(file, db, user)
    old = item.image_id
    item.image_id = image.id
    db.flush()
    _delete_image(db, old)
    db.commit()
    db.refresh(item)
    return item_out(item)


@router.delete("/activity-items/{item_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(require("activities.edit"))])
def delete_item(item_id: int, db: Session = Depends(get_db)):
    item = _item(db, item_id)
    a = db.get(Activity, item.activity_id)
    if a is not None and a.cover_item_id == item.id:
        a.cover_item_id = None
    image_id = item.image_id
    db.delete(item)
    db.flush()
    _delete_image(db, image_id)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/activities/{activity_id}/items/reorder", dependencies=[Depends(require("activities.edit"))])
def reorder_items(activity_id: int, payload: IdsIn, db: Session = Depends(get_db)):
    a = _activity(db, activity_id)
    position = {item_id: n for n, item_id in enumerate(payload.ids)}
    for i in a.items:
        if i.id in position:
            i.sort_order = position[i.id]
    db.commit()
    return admin_out(_activity(db, activity_id))


@router.get("/activities/{activity_id}/preview", dependencies=[Depends(require("activities.view"))])
def preview_activity(activity_id: int, db: Session = Depends(get_db)):
    """The activity exactly as the public page shows it, Draft or not (for Preview)."""
    return detail_out(db, _activity(db, activity_id))
