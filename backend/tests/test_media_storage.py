"""Uploaded images (Media library) are stored in the database, so they survive redeploys on hosts
without a permanent disk (DigitalOcean App Platform, Railway, Render). Files saved on disk by older
versions are still served and are copied into the database."""
import pytest
from sqlalchemy import text

from app.config import settings
from app.database import engine
from app.models import Media
from conftest import make_jpeg


@pytest.fixture
def upload_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "upload_dir", tmp_path)
    return tmp_path


def upload(c, content=None, name="photo.jpg"):
    r = c.post("/api/admin/media", files={"file": (name, content or make_jpeg(40, 30), "image/jpeg")})
    assert r.status_code == 201, r.text
    return r.json()


def test_upload_is_stored_in_the_database_not_on_disk(admin_client, client, db, upload_dir):
    jpeg = make_jpeg(40, 30)
    m = upload(admin_client, jpeg)
    assert list(upload_dir.iterdir()) == []
    assert db.get(Media, m["id"]).data == jpeg
    r = client.get(m["url"])
    assert r.status_code == 200
    assert r.content == jpeg
    assert r.headers["content-type"] == "image/jpeg"
    assert "immutable" in r.headers["cache-control"]


def test_image_survives_losing_the_disk(admin_client, client, upload_dir):
    m = upload(admin_client)
    for f in upload_dir.iterdir():  # a redeploy wipes the disk
        f.unlink()
    assert client.get(m["url"]).status_code == 200


def test_file_saved_on_disk_by_an_older_version_is_served_and_copied(client, db, upload_dir):
    jpeg = make_jpeg(20, 20)
    (upload_dir / "old123.jpg").write_bytes(jpeg)
    db.add(Media(filename="old123.jpg", original_name="old.jpg", content_type="image/jpeg", size=len(jpeg)))
    db.commit()
    r = client.get("/uploads/old123.jpg")
    assert r.status_code == 200 and r.content == jpeg
    db.expire_all()
    assert db.query(Media).filter_by(filename="old123.jpg").one().data == jpeg


def test_startup_copies_files_on_disk_into_the_database(db, upload_dir):
    from app.media_store import copy_disk_files_to_database

    jpeg = make_jpeg(10, 10)
    (upload_dir / "legacy.jpg").write_bytes(jpeg)
    db.add(Media(filename="legacy.jpg", original_name="", content_type="image/jpeg", size=len(jpeg)))
    db.add(Media(filename="gone.jpg", original_name="", content_type="image/jpeg", size=1))  # file already lost
    db.commit()
    assert copy_disk_files_to_database(db) == 1
    db.expire_all()
    assert db.query(Media).filter_by(filename="legacy.jpg").one().data == jpeg
    assert db.query(Media).filter_by(filename="gone.jpg").one().data is None


def test_unknown_or_odd_paths_are_404(client, upload_dir):
    (upload_dir / "stray.jpg").write_bytes(b"not in the library")
    assert client.get("/uploads/missing.jpg").status_code == 404
    assert client.get("/uploads/stray.jpg").status_code == 404  # only library files are served
    assert client.get("/uploads/..%2Fapp%2Fmain.py").status_code == 404


def test_deleted_image_is_gone(admin_client, client, upload_dir):
    m = upload(admin_client)
    assert admin_client.delete(f"/api/admin/media/{m['id']}").status_code == 204
    assert client.get(m["url"]).status_code == 404


def test_existing_media_table_gets_the_data_column(db):
    """Databases created by older versions have no data column: startup adds it."""
    from app.media_store import upgrade_schema

    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE media DROP COLUMN IF EXISTS data"))
    upgrade_schema(engine)
    upgrade_schema(engine)  # safe to run on every start
    with engine.connect() as conn:
        cols = conn.execute(text("SELECT column_name FROM information_schema.columns WHERE table_name = 'media'")).scalars().all()
    assert "data" in cols
