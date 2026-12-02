from sqlalchemy import select

from app.activities import seed_categories
from app.models import ActivityCategory

API = "/api/admin"


def create(c, title="Sports day", **fields):
    r = c.post(f"{API}/activities", json={"title": {"en": title}, **fields})
    assert r.status_code == 201, r.text
    return r.json()


def put(c, activity, **fields):
    return c.put(f"{API}/activities/{activity['id']}", json=fields)


def get(c, activity):
    return c.get(f"{API}/activities/{activity['id']}").json()


def first_category(c):
    return c.get(f"{API}/activity-categories").json()[0]


def all_categories(db):
    return db.scalars(select(ActivityCategory).order_by(ActivityCategory.sort_order, ActivityCategory.id)).all()


def test_categories_seeded_once(db):
    seed_categories(db)
    seed_categories(db)
    assert [c.name["en"] for c in all_categories(db)] == [
        "Classroom learning", "Arts & culture", "Sports", "Ceremonies & events", "Field trips", "Teachers",
    ]


def test_create_activity_is_draft(admin_client):
    a = create(admin_client, title="Sports day")
    assert a["is_published"] is False
    assert a["slug"] == "sports-day"
    assert a["layout"] == "gallery"
    assert a["activity_date"]  # defaults to today


def test_same_title_gets_unique_slug(admin_client):
    create(admin_client, title="Sports day")
    assert create(admin_client, title="Sports day")["slug"] == "sports-day-2"
    assert create(admin_client, title="Sports Day!")["slug"] == "sports-day-3"


def test_non_latin_title_slug(admin_client):
    assert create(admin_client, title="ງານກິລາ")["slug"].startswith("activity")


def test_title_required(admin_client):
    assert admin_client.post(f"{API}/activities", json={"title": {"en": "  "}}).status_code == 422


def test_publish_requires_consent(admin_client):
    a = create(admin_client)
    r = put(admin_client, a, is_published=True)
    assert r.status_code == 422
    assert "Parents agreed" in r.json()["detail"]


def test_publish_with_consent(admin_client):
    a = create(admin_client)
    r = put(admin_client, a, is_published=True, consent_confirmed=True)
    assert r.status_code == 200, r.text
    assert r.json()["is_published"] is True and r.json()["published_at"]


def test_update_fields(admin_client):
    a = create(admin_client)
    c = first_category(admin_client)
    r = put(admin_client, a, summary={"en": "Relay races"}, activity_date="2026-11-28", category_id=c["id"], layout="story")
    body = r.json()
    assert (body["summary"]["en"], body["activity_date"], body["category_id"], body["layout"]) == ("Relay races", "2026-11-28", c["id"], "story")


def test_story_html_is_sanitized(admin_client):
    a = put(admin_client, create(admin_client), story_html={"en": "<p>Hi</p><script>x</script>"}).json()
    assert "<script" not in a["story_html"]["en"] and "<p>Hi</p>" in a["story_html"]["en"]


def test_invalid_layout_rejected(admin_client):
    assert put(admin_client, create(admin_client), layout="grid").status_code == 422


def test_unknown_category_rejected(admin_client):
    assert put(admin_client, create(admin_client), category_id=9999).status_code == 422


def test_delete_category_keeps_activities(admin_client):
    c = first_category(admin_client)
    a = create(admin_client, category_id=c["id"])
    assert admin_client.delete(f"{API}/activity-categories/{c['id']}").status_code == 204
    assert get(admin_client, a)["category_id"] is None


def test_category_crud_and_reorder(admin_client):
    new = admin_client.post(f"{API}/activity-categories", json={"name": {"en": "Music"}, "color": "rose", "icon": "fa-solid fa-music"}).json()
    assert new["name"]["en"] == "Music"
    ids = [c["id"] for c in admin_client.get(f"{API}/activity-categories").json()]
    admin_client.post(f"{API}/activity-categories/reorder", json={"ids": ids[::-1]})
    assert [c["id"] for c in admin_client.get(f"{API}/activity-categories").json()] == ids[::-1]
    r = admin_client.put(f"{API}/activity-categories/{new['id']}", json={"name": {"en": "Music & dance"}, "color": "rose", "icon": "fa-solid fa-music"})
    assert r.json()["name"]["en"] == "Music & dance"


def test_list_and_delete(admin_client):
    a = create(admin_client)
    assert [x["id"] for x in admin_client.get(f"{API}/activities").json()] == [a["id"]]
    assert admin_client.delete(f"{API}/activities/{a['id']}").status_code == 204
    assert admin_client.get(f"{API}/activities/{a['id']}").status_code == 404


def test_requires_login(client):
    assert client.get(f"{API}/activities").status_code == 401


def test_activities_block_can_be_added_to_a_page(admin_client):
    menu = admin_client.post(f"{API}/menus", json={"slug": "gallery", "label": {"en": "Gallery"}, "menu_type": "page"}).json()
    r = admin_client.post(f"{API}/menus/{menu['id']}/blocks", json={"block_type": "activities", "data": {"show": "all", "title": {"en": "Gallery"}}})
    assert r.status_code == 201, r.text
