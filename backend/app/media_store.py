"""Images of the Media library (Hero banner, logo, Image + text, …) live in the database.

Hosts such as DigitalOcean App Platform, Railway and Render start every deploy with an empty disk,
so files saved there disappear. Older versions saved these images in `backend/uploads/`; such
files are copied into the database at startup (and when first requested), and served from there.
"""
from pathlib import Path

from sqlalchemy import Engine, select, text
from sqlalchemy.orm import Session

from .config import settings
from .models import Media


def upgrade_schema(engine: Engine) -> None:
    """Add columns that newer versions need to tables created by older versions (idempotent)."""
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE media ADD COLUMN IF NOT EXISTS data BYTEA"))


def _disk_file(filename: str) -> Path | None:
    if Path(filename).name != filename:
        return None
    path = settings.upload_dir / filename
    return path if path.is_file() else None


def copy_disk_files_to_database(db: Session) -> int:
    """Store in the database every library image that is still only on disk. Returns how many."""
    copied = 0
    for media in db.scalars(select(Media).where(Media.data.is_(None))):
        path = _disk_file(media.filename)
        if path is not None:
            media.data = path.read_bytes()
            copied += 1
    db.commit()
    return copied


def media_content(db: Session, filename: str) -> Media | None:
    """The library image with this file name and its bytes, or None (unknown, or its file is lost)."""
    media = db.scalar(select(Media).where(Media.filename == filename))
    if media is None:
        return None
    if media.data is None:
        path = _disk_file(filename)
        if path is None:
            return None
        media.data = path.read_bytes()
        db.commit()
    return media
