import pytest
from sqlalchemy import func, select

from app.activities import parse_video_url
from app.models import StoredImage
from conftest import make_jpeg
from test_activities_admin import API, create, get


def upload_bytes(c, activity, data: bytes, name="photo.jpg"):
    return c.post(f"{API}/activities/{activity['id']}/photos", files={"file": (name, data, "image/jpeg")})


def upload(c, activity, w=800, h=600):
    r = upload_bytes(c, activity, make_jpeg(w, h))
    assert r.status_code == 201, r.text
    return r.json()


def add_video(c, activity, url="https://youtu.be/dQw4w9WgXcQ"):
    return c.post(f"{API}/activities/{activity['id']}/videos", json={"url": url})


def test_upload_photo_appends(admin_client):
    a = create(admin_client)
    i1 = upload(admin_client, a, 4000, 3000)
    i2 = upload(admin_client, a)
    assert [i1["sort_order"], i2["sort_order"]] == [0, 1]
    assert i1["kind"] == "photo" and i1["image"]["width"] == 1600
    assert [i["id"] for i in get(admin_client, a)["items"]] == [i1["id"], i2["id"]]


def test_upload_rejects_non_image(admin_client):
    r = upload_bytes(admin_client, create(admin_client), b"not an image")
    assert r.status_code == 415 and "JPEG" in r.json()["detail"]


def test_upload_too_big(admin_client):
    r = upload_bytes(admin_client, create(admin_client), b"\xff\xd8" + b"0" * (15 * 1024 * 1024 + 1))
    assert r.status_code == 413


@pytest.mark.parametrize(
    "url,expected",
    [
        ("https://www.youtube.com/watch?v=dQw4w9WgXcQ", ("youtube", "dQw4w9WgXcQ")),
        ("https://youtu.be/dQw4w9WgXcQ?t=3", ("youtube", "dQw4w9WgXcQ")),
        ("https://www.youtube.com/shorts/dQw4w9WgXcQ", ("youtube", "dQw4w9WgXcQ")),
        ("https://m.youtube.com/watch?v=dQw4w9WgXcQ&feature=share", ("youtube", "dQw4w9WgXcQ")),
        ("https://www.facebook.com/sonxai/videos/123456789/", ("facebook", "https://www.facebook.com/sonxai/videos/123456789/")),
        ("https://fb.watch/abcDEF12/", ("facebook", "https://fb.watch/abcDEF12/")),
    ],
)
def test_parse_video_url(url, expected):
    assert parse_video_url(url) == expected


@pytest.mark.parametrize(
    "url",
    [
        "javascript:alert(1)",
        "https://example.com/v.mp4",
        "http://www.youtube.com/watch?v=dQw4w9WgXcQ",
        "https://www.youtube.com.evil.com/watch?v=dQw4w9WgXcQ",
        "https://www.youtube.com/watch?v=short",
        "https://www.facebook.com/sonxai",
        "",
    ],
)
def test_bad_video_links_refused(admin_client, url):
    r = add_video(admin_client, create(admin_client), url)
    assert r.status_code == 422
    assert "YouTube or Facebook" in r.json()["detail"]


def test_add_video(admin_client):
    a = create(admin_client)
    v = add_video(admin_client, a).json()
    assert v["kind"] == "video"
    assert v["video"] == {"provider": "youtube", "ref": "dQw4w9WgXcQ", "thumb_url": "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"}


def test_facebook_video_thumbnail(admin_client):
    a = create(admin_client)
    v = add_video(admin_client, a, "https://www.facebook.com/sonxai/videos/123456789/").json()
    assert v["video"]["thumb_url"] is None
    r = admin_client.put(f"{API}/activity-items/{v['id']}/thumbnail", files={"file": ("t.jpg", make_jpeg(640, 360), "image/jpeg")})
    assert r.status_code == 200 and r.json()["video"]["thumb_url"].startswith("/api/public/images/")


def test_update_caption(admin_client):
    a = create(admin_client)
    i = upload(admin_client, a)
    r = admin_client.put(f"{API}/activity-items/{i['id']}", json={"caption": {"en": "Relay race"}, "alt": {"en": "Children running"}})
    assert r.json()["caption"] == {"en": "Relay race"} and r.json()["alt"] == {"en": "Children running"}


def test_reorder(admin_client):
    a = create(admin_client)
    ids = [upload(admin_client, a)["id"] for _ in range(3)]
    admin_client.post(f"{API}/activities/{a['id']}/items/reorder", json={"ids": ids[::-1]})
    assert [i["id"] for i in get(admin_client, a)["items"]] == ids[::-1]


def test_delete_item_removes_image(admin_client, db):
    a = create(admin_client)
    i = upload(admin_client, a)
    assert admin_client.delete(f"{API}/activity-items/{i['id']}").status_code == 204
    assert db.get(StoredImage, i["image"]["id"]) is None
    assert get(admin_client, a)["items"] == []


def test_delete_activity_removes_images(admin_client, db):
    a = create(admin_client)
    upload(admin_client, a)
    upload(admin_client, a)
    admin_client.delete(f"{API}/activities/{a['id']}")
    assert db.scalar(select(func.count(StoredImage.id))) == 0


def test_cover_falls_back_to_first_photo(admin_client):
    a = create(admin_client)
    add_video(admin_client, a)
    i = upload(admin_client, a)
    assert get(admin_client, a)["cover_image_id"] == i["image"]["id"]


def test_chosen_cover(admin_client):
    a = create(admin_client)
    upload(admin_client, a)
    second = upload(admin_client, a)
    admin_client.put(f"{API}/activities/{a['id']}", json={"cover_item_id": second["id"]})
    assert get(admin_client, a)["cover_image_id"] == second["image"]["id"]


def test_items_sort_by_position_then_upload_order():
    # PostgreSQL gives no order for equal positions, so the tie-break must be explicit.
    from app.models import Activity

    order_by = [str(c) for c in Activity.items.property.order_by]
    assert order_by == ["activity_items.sort_order", "activity_items.id"]
