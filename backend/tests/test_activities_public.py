from datetime import date

import pytest

from app.activities import school_year
from app.config import settings
from test_activities_admin import API, create, first_category
from test_activity_items import add_video, upload

PUBLIC = "/api/public/activities"


def publish(c, title="Activity", date=None, category_id=None, photos=0):
    fields = {"category_id": category_id} if category_id else {}
    a = create(c, title=title, **fields)
    for _ in range(photos):
        upload(c, a)
    body = {"is_published": True, "consent_confirmed": True}
    if date:
        body["activity_date"] = date
    r = c.put(f"{API}/activities/{a['id']}", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def publish_with_video(c):
    a = create(c, title="With video")
    add_video(c, a)
    c.put(f"{API}/activities/{a['id']}", json={"is_published": True, "consent_confirmed": True})
    return a


def publish_n(c, n):
    for k in range(n):
        publish(c, title=f"Activity {k}", date=f"2026-10-{k + 1:02d}")


def test_drafts_hidden(client, admin_client):
    a = create(admin_client)
    assert client.get(PUBLIC).json()["total"] == 0
    assert client.get(f"{PUBLIC}/{a['slug']}").status_code == 404


def test_card_shape(client, admin_client):
    c = first_category(admin_client)
    publish(admin_client, title="Sports day", date="2026-11-28", category_id=c["id"], photos=2)
    card = client.get(PUBLIC).json()["items"][0]
    assert card["slug"] == "sports-day" and card["date"] == "2026-11-28"
    assert card["category"]["id"] == c["id"] and card["category"]["name"]["en"]
    assert card["photo_count"] == 2 and card["video_count"] == 0
    assert set(card["cover"]) == {"id", "width", "height"}


def test_newest_first_and_page_size(client, admin_client):
    publish_n(admin_client, 13)
    r = client.get(PUBLIC).json()
    assert len(r["items"]) == 12 and r["pages"] == 2 and r["total"] == 13
    assert r["items"][0]["date"] == "2026-10-13" and r["items"][1]["date"] == "2026-10-12"
    assert len(client.get(f"{PUBLIC}?page=2").json()["items"]) == 1


def test_limit_latest_three(client, admin_client):
    publish_n(admin_client, 5)
    assert len(client.get(f"{PUBLIC}?limit=3").json()["items"]) == 3
    assert client.get(f"{PUBLIC}?limit=7").status_code == 422


def test_school_year_boundaries():
    assert school_year(date(2026, 8, 31)) == 2025
    assert school_year(date(2026, 9, 1)) == 2026


def test_filter_year(client, admin_client):
    publish(admin_client, date="2026-08-31")
    publish(admin_client, date="2026-09-01")
    r = client.get(f"{PUBLIC}?year=2026").json()
    assert r["total"] == 1 and r["items"][0]["date"] == "2026-09-01"
    assert r["years"] == [2026, 2025]


def test_filter_type_video(client, admin_client):
    publish(admin_client)
    publish_with_video(admin_client)
    r = client.get(f"{PUBLIC}?type=video").json()
    assert r["total"] == 1 and r["items"][0]["video_count"] == 1


def test_filter_type_photo(client, admin_client):
    publish(admin_client, photos=1)
    publish_with_video(admin_client)
    assert client.get(f"{PUBLIC}?type=photo").json()["total"] == 1


def test_filter_category(client, admin_client):
    c = first_category(admin_client)
    publish(admin_client, category_id=c["id"])
    publish(admin_client)
    assert client.get(f"{PUBLIC}?category={c['id']}").json()["total"] == 1


def test_categories_listed(client, admin_client):
    r = client.get(PUBLIC).json()
    assert [c["name"]["en"] for c in r["categories"]][:2] == ["Classroom learning", "Arts & culture"]


def test_detail_newer_older(client, admin_client):
    older = publish(admin_client, title="Older", date="2026-10-01")
    newest = publish(admin_client, title="Newest", date="2026-10-03")
    middle = publish(admin_client, title="Middle", date="2026-10-02", photos=1)
    d = client.get(f"{PUBLIC}/{middle['slug']}").json()
    assert d["older"]["slug"] == older["slug"] and d["newer"]["slug"] == newest["slug"]
    assert d["layout"] == "gallery" and len(d["items"]) == 1 and "story_html" in d
    assert client.get(f"{PUBLIC}/{newest['slug']}").json()["newer"] is None


def test_activity_without_photos(client, admin_client):
    a = publish(admin_client)
    d = client.get(f"{PUBLIC}/{a['slug']}").json()
    assert d["cover"] is None and d["items"] == []


def test_preview_shows_draft(admin_client, client):
    a = create(admin_client)
    assert admin_client.get(f"{API}/activities/{a['id']}/preview").json()["slug"] == a["slug"]
    assert client.get(f"{API}/activities/{a['id']}/preview").status_code == 401


@pytest.mark.skipif(not (settings.frontend_dist / "index.html").is_file(), reason="needs the built frontend (npm run build)")
def test_csp_allows_video_frames(client):
    csp = client.get("/").headers.get("content-security-policy", "")
    assert "frame-src 'self' https://www.youtube-nocookie.com https://www.facebook.com" in csp
