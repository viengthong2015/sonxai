"""Fixes from the final review of the Activities feature."""
from contextlib import contextmanager
from io import BytesIO

import pytest
from PIL import Image
from sqlalchemy import event

from app.config import settings
from app.database import engine
from app.images import ImageError, process_image
from conftest import make_jpeg
from test_activities_admin import API, create, get
from test_activities_public import PUBLIC, publish
from test_activity_items import upload


@contextmanager
def captured_sql():
    statements: list[str] = []

    def before(conn, cursor, statement, params, context, executemany):
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", before)
    try:
        yield statements
    finally:
        event.remove(engine, "before_cursor_execute", before)


def _loads_photo_bytes(statements: list[str]) -> bool:
    return any("stored_images.large" in s or "stored_images.thumb" in s for s in statements)


# C1 — listings and pages must not pull every photo's bytes from the database.
def test_listing_and_page_do_not_load_photo_bytes(client, admin_client):
    a = publish(admin_client, title="Sports day", photos=2)
    with captured_sql() as sql:
        assert client.get(PUBLIC).status_code == 200
        assert client.get(f"{PUBLIC}/{a['slug']}").status_code == 200
    assert not _loads_photo_bytes(sql)


def test_admin_activity_does_not_load_photo_bytes(admin_client):
    a = create(admin_client)
    upload(admin_client, a)
    with captured_sql() as sql:
        get(admin_client, a)
        upload(admin_client, a)
    # The upload itself inserts bytes; no statement may *select* them.
    assert not any(s.lstrip().upper().startswith("SELECT") and ("stored_images.large" in s or "stored_images.thumb" in s) for s in sql)


def test_image_route_reads_only_the_requested_size(client, admin_client):
    a = publish(admin_client, photos=1)
    image_id = get(admin_client, a)["items"][0]["image"]["id"]
    with captured_sql() as sql:
        assert client.get(f"/api/public/images/{image_id}/thumb").status_code == 200
    assert not any("stored_images.large" in s for s in sql)


# C2 — photos of activities that are not published are not public.
def test_draft_photo_is_not_public(client, admin_client):
    a = create(admin_client)
    image_id = upload(admin_client, a)["image"]["id"]
    assert client.get(f"/api/public/images/{image_id}/large").status_code == 404


def test_draft_photo_visible_to_staff_without_caching(admin_client):
    a = create(admin_client)
    image_id = upload(admin_client, a)["image"]["id"]
    r = admin_client.get(f"/api/public/images/{image_id}/thumb")
    assert r.status_code == 200
    assert "no-store" in r.headers["cache-control"] and "public" not in r.headers["cache-control"]


def test_unpublished_photo_stops_being_public(client, admin_client):
    a = publish(admin_client, photos=1)
    image_id = get(admin_client, a)["items"][0]["image"]["id"]
    r = client.get(f"/api/public/images/{image_id}/large")
    assert r.status_code == 200 and "public" in r.headers["cache-control"] and "immutable" not in r.headers["cache-control"]
    admin_client.put(f"{API}/activities/{a['id']}", json={"is_published": False})
    assert client.get(f"/api/public/images/{image_id}/large").status_code == 404


# I1 — the site may frame its own pages (User manual → Page map) plus the two video players.
@pytest.mark.skipif(not (settings.frontend_dist / "index.html").is_file(), reason="needs the built frontend (npm run build)")
def test_csp_allows_own_frames_and_video_players(client):
    csp = client.get("/").headers.get("content-security-policy", "")
    assert "frame-src 'self' https://www.youtube-nocookie.com https://www.facebook.com" in csp


# I2 — huge images are refused before they are decoded.
def test_huge_image_refused_before_decoding():
    img = Image.new("1", (11000, 10000))  # 110 MP, a tiny file
    out = BytesIO()
    img.save(out, "PNG")
    with pytest.raises(ImageError, match="too large"):
        process_image(out.getvalue())


def test_phone_sized_photo_still_accepted():
    r = process_image(make_jpeg(8000, 6000))  # 48 MP phone camera
    assert max(r.width, r.height) == 1600


# I3 — once published, an activity keeps its address even if it goes back to Draft and is renamed.
def test_address_fixed_after_first_publish(admin_client):
    a = publish(admin_client, title="Sports day")
    admin_client.put(f"{API}/activities/{a['id']}", json={"is_published": False})
    admin_client.put(f"{API}/activities/{a['id']}", json={"title": {"en": "Sports day 2026"}})
    r = admin_client.put(f"{API}/activities/{a['id']}", json={"is_published": True}).json()
    assert r["slug"] == "sports-day"
