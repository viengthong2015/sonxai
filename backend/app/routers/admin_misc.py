"""Admin endpoints for dashboard, site settings, applications, media and fonts.

Every endpoint checks the signed-in user's permissions (access.py). Users & Roles: admin_users.py.
"""

import copy
import uuid

from fastapi import APIRouter, Body, Depends, File, HTTPException, Query, UploadFile, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..access import CONTENT_EDITING, ensure_any, has_permission, language_codes, require, only_translations_differ
from ..config import settings
from ..database import get_db
from ..deps import get_current_user
from ..models import Application, Block, LanguageFont, Media, Menu, User
from ..sanitize import ContentError, sanitize_content
from ..schemas import ApplicationList, ApplicationOut, ApplicationUpdate, MediaOut
from ..services import build_snapshot, diff_snapshots, effective_settings, get_settings_row, latest_publication
from ..translations import LanguageError, normalize_languages, translation_progress

router = APIRouter(prefix="/api/admin", tags=["admin: site"], dependencies=[Depends(get_current_user)])


# ---------------------------------------------------------------- dashboard
@router.get("/dashboard")
def dashboard(user: User = Depends(require("dashboard.view")), db: Session = Depends(get_db)):
    live = latest_publication(db)
    diff = diff_snapshots(live.snapshot if live else None, build_snapshot(db))
    out = {
        "menus": db.scalar(select(func.count(Menu.id))) or 0,
        "pages": db.scalar(select(func.count(Menu.id)).where(Menu.menu_type == "page")) or 0,
        "blocks": db.scalar(select(func.count(Block.id))) or 0,
        # Applications hold parents' names and phone numbers: only for those who may see them.
        "applications_new": None,
        "applications_total": None,
        "has_changes": diff["has_changes"],
        "last_published_at": live.published_at if live else None,
        "recent_applications": [],
    }
    if has_permission(user, "applications.view"):
        out["applications_new"] = db.scalar(select(func.count(Application.id)).where(Application.status == "new")) or 0
        out["applications_total"] = db.scalar(select(func.count(Application.id))) or 0
        out["recent_applications"] = [
            ApplicationOut.model_validate(a)
            for a in db.scalars(select(Application).order_by(Application.id.desc()).limit(5))
        ]
    return out


# ---------------------------------------------------------------- settings
@router.get("/settings")
def get_site_settings(db: Session = Depends(get_db)):
    """Every signed-in user may read the settings: most screens need the languages and names."""
    row = get_settings_row(db)
    db.commit()
    return effective_settings(row.data)


def _check_settings_change(user: User, old: dict, new: dict) -> None:
    """The settings hold three parts with their own permissions: the language list (Languages),
    the interface translations (Translations → Website text) and everything else (Site settings),
    whose translations may also be saved by translators."""
    for key in old.keys() | new.keys():
        before, after = old.get(key), new.get(key)
        if before == after:
            continue
        if key == "languages":
            ensure_any(user, "languages.edit")
        elif key == "ui_strings":
            # Removing a language drops its interface translations: part of removing it.
            kept = {code: v for code, v in (before or {}).items() if code in language_codes(new)}
            if not (after == kept and has_permission(user, "languages.edit")):
                ensure_any(user, "translations.edit")
        elif not has_permission(user, "settings.edit"):
            if not (has_permission(user, "translations.edit") and only_translations_differ(before, after, language_codes(new))):
                ensure_any(user, "settings.edit")


def _comparable(stored: dict | None) -> dict:
    """The stored settings as a save would leave them (defaults filled in, languages completed),
    so that only real changes are checked."""
    current = effective_settings(copy.deepcopy(stored))
    try:
        return effective_settings(normalize_languages(sanitize_content(current)))
    except (ContentError, LanguageError):
        return current


@router.put("/settings")
def update_site_settings(data: dict = Body(...), user: User = Depends(require("settings.edit", "translations.edit", "languages.edit")), db: Session = Depends(get_db)):
    try:
        clean = normalize_languages(sanitize_content(data))
    except (ContentError, LanguageError) as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e)) from e
    row = get_settings_row(db)
    _check_settings_change(user, _comparable(row.data), _comparable(clean))
    row.data = clean
    db.commit()
    return effective_settings(row.data)


@router.get("/translations/progress", dependencies=[Depends(require("translations.view"))])
def get_translation_progress(db: Session = Depends(get_db)):
    """How much of the draft content is translated from English, per language and per page."""
    snapshot = build_snapshot(db)
    languages = effective_settings(snapshot.get("settings"))["languages"]
    return translation_progress(snapshot, languages)


# ---------------------------------------------------------------- applications
def _get_application(db: Session, app_id: int) -> Application:
    app = db.get(Application, app_id)
    if app is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Application not found.")
    return app


@router.get("/applications", response_model=ApplicationList, dependencies=[Depends(require("applications.view"))])
def list_applications(
    status_filter: str | None = Query(default=None, alias="status"),
    q: str | None = Query(default=None, max_length=100),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    stmt = select(Application)
    if status_filter:
        stmt = stmt.where(Application.status == status_filter)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                Application.parent_name.ilike(like),
                Application.child_name.ilike(like),
                Application.phone.ilike(like),
            )
        )
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    items = db.scalars(stmt.order_by(Application.id.desc()).limit(limit).offset(offset)).all()
    return {"items": items, "total": total}


@router.patch("/applications/{app_id}", response_model=ApplicationOut, dependencies=[Depends(require("applications.edit"))])
def update_application(app_id: int, payload: ApplicationUpdate, db: Session = Depends(get_db)):
    app = _get_application(db, app_id)
    if payload.status is not None:
        app.status = payload.status
    if payload.admin_notes is not None:
        app.admin_notes = payload.admin_notes
    db.commit()
    db.refresh(app)
    return app


@router.delete("/applications/{app_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(require("applications.delete"))])
def delete_application(app_id: int, db: Session = Depends(get_db)):
    db.delete(_get_application(db, app_id))
    db.commit()


# ---------------------------------------------------------------- media
_IMAGE_SIGNATURES = (
    (b"\x89PNG\r\n\x1a\n", "image/png", ".png"),
    (b"\xff\xd8\xff", "image/jpeg", ".jpg"),
    (b"GIF87a", "image/gif", ".gif"),
    (b"GIF89a", "image/gif", ".gif"),
)


def _detect_image(head: bytes) -> tuple[str, str] | None:
    for sig, ctype, ext in _IMAGE_SIGNATURES:
        if head.startswith(sig):
            return ctype, ext
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp", ".webp"
    return None


def _media_out(m: Media) -> MediaOut:
    return MediaOut(
        id=m.id,
        url=f"/uploads/{m.filename}",
        original_name=m.original_name,
        content_type=m.content_type,
        size=m.size,
        created_at=m.created_at,
    )


# The Media library: for everyone who may add or change pages, activities or site settings.
@router.get("/media", response_model=list[MediaOut], dependencies=[Depends(require(*CONTENT_EDITING))])
def list_media(db: Session = Depends(get_db)):
    return [_media_out(m) for m in db.scalars(select(Media).order_by(Media.id.desc()).limit(200))]


@router.post("/media", response_model=MediaOut, status_code=status.HTTP_201_CREATED)
async def upload_media(
    file: UploadFile = File(...),
    user: User = Depends(require(*CONTENT_EDITING)),
    db: Session = Depends(get_db),
):
    max_bytes = settings.max_upload_mb * 1024 * 1024
    content = await file.read(max_bytes + 1)
    if len(content) > max_bytes:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"Images must be {settings.max_upload_mb} MB or smaller.")
    detected = _detect_image(content[:16])
    if detected is None:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Only PNG, JPEG, GIF and WebP images are allowed.")
    ctype, ext = detected
    filename = f"{uuid.uuid4().hex}{ext}"
    # Stored in the database, not on disk: hosts like App Platform wipe the disk on every deploy.
    media = Media(
        filename=filename,
        data=content,
        original_name=(file.filename or "")[:255],
        content_type=ctype,
        size=len(content),
        uploaded_by_id=user.id,
    )
    db.add(media)
    db.commit()
    db.refresh(media)
    return _media_out(media)


@router.delete("/media/{media_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(require(*CONTENT_EDITING))])
def delete_media(media_id: int, db: Session = Depends(get_db)):
    media = db.get(Media, media_id)
    if media is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found.")
    path = settings.upload_dir / media.filename  # a copy saved on disk by an older version
    db.delete(media)
    db.commit()
    path.unlink(missing_ok=True)


# ---------------------------------------------------------------- language fonts
def _detect_font(head: bytes) -> tuple[str, str] | None:
    """(content type, CSS format) from the file's first bytes; the extension is not trusted."""
    if head.startswith(b"wOF2"):
        return "font/woff2", "woff2"
    if head.startswith(b"wOFF"):
        return "font/woff", "woff"
    if head.startswith(b"OTTO"):
        return "font/otf", "opentype"
    if head.startswith(b"\x00\x01\x00\x00") or head.startswith(b"true"):
        return "font/ttf", "truetype"
    return None


@router.post("/fonts", status_code=status.HTTP_201_CREATED)
async def upload_font(
    file: UploadFile = File(...),
    user: User = Depends(require("languages.edit")),
    db: Session = Depends(get_db),
):
    max_bytes = settings.max_font_mb * 1024 * 1024
    content = await file.read(max_bytes + 1)
    if len(content) > max_bytes:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"Fonts must be {settings.max_font_mb} MB or smaller.")
    detected = _detect_font(content[:4])
    if detected is None:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Only WOFF2, WOFF, TTF and OTF font files are allowed.")
    ctype, fmt = detected
    font = LanguageFont(
        original_name=(file.filename or "font")[:255],
        content_type=ctype,
        format=fmt,
        size=len(content),
        data=content,
        uploaded_by_id=user.id,
    )
    db.add(font)
    db.commit()
    db.refresh(font)
    return {"id": font.id, "name": font.original_name, "format": font.format, "size": font.size}
