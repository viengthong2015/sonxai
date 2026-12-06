"""Users & Roles: what each role may do, enforced by the server on every admin action."""
import pytest
from fastapi.testclient import TestClient

from app.access import ensure_roles
from app.config import settings
from app.main import app
from app.models import Role, User
from app.security import create_access_token, hash_password

API = "/api/admin"


# ---------------------------------------------------------------- every admin action needs its permission
# (method, path, permission). With the permission the server must not answer 403 (404/422 are fine:
# the ids and bodies are dummies); without any permission it must answer 403.
ACTIONS = [
    ("GET", "/dashboard", "dashboard.view"),
    ("GET", "/stats", "stats.view"),
    ("GET", "/menus", "pages.view"),
    ("GET", "/menus/1", "pages.view"),
    ("POST", "/menus", "pages.create"),
    ("PUT", "/menus/1", "pages.edit"),
    ("DELETE", "/menus/1", "pages.delete"),
    ("POST", "/menus/reorder", "pages.edit"),
    ("GET", "/menus/1/blocks", "pages.view"),
    ("POST", "/menus/1/blocks", "pages.create"),
    ("PUT", "/blocks/1", "pages.edit"),
    ("DELETE", "/blocks/1", "pages.delete"),
    ("POST", "/blocks/1/duplicate", "pages.create"),
    ("POST", "/menus/1/blocks/reorder", "pages.edit"),
    ("GET", "/preview/site", "pages.view"),
    ("GET", "/preview/home", "pages.view"),
    ("GET", "/preview/pages/x", "pages.view"),
    ("GET", "/publications", "publish.view"),
    ("POST", "/publish", "publish.publish"),
    ("POST", "/publications/1/restore", "publish.publish"),
    ("PUT", "/settings", "settings.edit"),
    ("GET", "/translations/progress", "translations.view"),
    ("PUT", "/admin-ui/strings/lo", "translations.edit"),
    ("POST", "/translate", "translations.edit"),
    ("POST", "/translate", "pages.edit"),
    ("GET", "/applications", "applications.view"),
    ("PATCH", "/applications/1", "applications.edit"),
    ("DELETE", "/applications/1", "applications.delete"),
    ("GET", "/media", "pages.edit"),
    ("POST", "/media", "activities.edit"),
    ("DELETE", "/media/1", "settings.edit"),
    ("POST", "/fonts", "languages.edit"),
    ("GET", "/activity-categories", "activities.view"),
    ("POST", "/activity-categories", "activities.create"),
    ("PUT", "/activity-categories/1", "activities.edit"),
    ("DELETE", "/activity-categories/1", "activities.delete"),
    ("POST", "/activity-categories/reorder", "activities.edit"),
    ("GET", "/activities", "activities.view"),
    ("POST", "/activities", "activities.create"),
    ("GET", "/activities/1", "activities.view"),
    ("PUT", "/activities/1", "activities.edit"),
    ("DELETE", "/activities/1", "activities.delete"),
    ("POST", "/activities/1/photos", "activities.edit"),
    ("POST", "/activities/1/videos", "activities.edit"),
    ("PUT", "/activity-items/1", "activities.edit"),
    ("PUT", "/activity-items/1/thumbnail", "activities.edit"),
    ("DELETE", "/activity-items/1", "activities.edit"),
    ("POST", "/activities/1/items/reorder", "activities.edit"),
    ("GET", "/activities/1/preview", "activities.view"),
    ("GET", "/users", "users.view"),
    ("POST", "/users", "users.create"),
    ("PUT", "/users/1", "users.edit"),
    ("DELETE", "/users/1", "users.delete"),
    ("GET", "/roles", "users.view"),
    ("POST", "/roles", "users.create"),
    ("PUT", "/roles/1", "users.edit"),
    ("DELETE", "/roles/1", "users.delete"),
    ("GET", "/permissions", "users.view"),
    ("GET", "/records/person-types", "records.view"),
    ("GET", "/records/attributes", "records.setup"),
    ("POST", "/records/attributes", "records.setup"),
]


@pytest.mark.parametrize(("method", "path", "code"), ACTIONS)
def test_each_admin_action_needs_its_permission(client_as, method, path, code):
    nobody = client_as()
    allowed = client_as(code)
    assert nobody.request(method, API + path, json={}).status_code == 403
    assert allowed.request(method, API + path, json={}).status_code != 403


def test_everyone_signed_in_may_read_settings_and_publish_status(client_as):
    c = client_as()
    assert c.get(f"{API}/settings").status_code == 200
    assert c.get(f"{API}/publish/status").status_code == 200
    assert c.get(f"{API}/translate/status").status_code == 200


def test_view_only_role_cannot_change_anything(admin_client, client_as):
    menu = admin_client.post(f"{API}/menus", json={"slug": "about", "label": {"en": "About"}}).json()
    viewer = client_as("pages.view")
    assert viewer.get(f"{API}/menus").status_code == 200
    assert viewer.put(f"{API}/menus/{menu['id']}", json={**menu, "slug": "x"}).status_code == 403
    assert viewer.delete(f"{API}/menus/{menu['id']}").status_code == 403
    assert admin_client.get(f"{API}/menus/{menu['id']}").json()["slug"] == "about"


def test_user_without_a_role_may_do_nothing(client, db):
    ensure_roles(db)  # existing accounts were given a role already; this one is new
    user = User(username="norole", password_hash=hash_password("password123"))
    db.add(user)
    db.commit()
    client.cookies.set(settings.cookie_name, create_access_token(user))
    assert client.get(f"{API}/menus").status_code == 403
    me = client.get("/api/auth/me").json()
    assert me["permissions"] == [] and me["role"] is None


# ---------------------------------------------------------------- /auth/me
def test_me_shows_role_and_permissions(admin_client, client_as):
    me = admin_client.get("/api/auth/me").json()
    assert me["permissions"] == ["*"]
    assert me["role"] == {"id": me["role"]["id"], "name": "Administrator", "is_system": True}
    c = client_as("pages.edit", "pages.view", "records.view")
    assert c.get("/api/auth/me").json()["permissions"] == ["pages.view", "pages.edit", "records.view"]


def test_users_choose_their_own_language(admin_client):
    r = admin_client.put("/api/auth/me/language", json={"language": "lo"})
    assert r.status_code == 200 and r.json()["language"] == "lo"
    assert admin_client.get("/api/auth/me").json()["language"] == "lo"
    assert admin_client.put("/api/auth/me/language", json={"language": "not a code"}).status_code == 422
    assert admin_client.put("/api/auth/me/language", json={"language": None}).json()["language"] is None


# ---------------------------------------------------------------- roles
def test_admin_creates_a_role_and_view_is_added_to_each_action(admin_client):
    r = admin_client.post(f"{API}/roles", json={"name": "Editor", "description": "Pages", "permissions": ["pages.edit", "publish.publish"]})
    assert r.status_code == 201, r.text
    role = r.json()
    assert role["permissions"] == ["pages.view", "pages.edit", "publish.view", "publish.publish"]
    assert role["user_count"] == 0 and role["is_system"] is False
    names = [x["name"] for x in admin_client.get(f"{API}/roles").json()]
    assert names == ["Administrator", "Editor"]


def test_role_names_are_unique_and_permissions_known(admin_client):
    assert admin_client.post(f"{API}/roles", json={"name": "Editor", "permissions": []}).status_code == 201
    assert admin_client.post(f"{API}/roles", json={"name": "editor ", "permissions": []}).status_code == 409
    assert admin_client.post(f"{API}/roles", json={"name": "Other", "permissions": ["pages.fly"]}).status_code == 422
    assert admin_client.post(f"{API}/roles", json={"name": "Star", "permissions": ["*"]}).status_code == 422


def test_the_administrator_role_cannot_be_changed_or_deleted(admin_client):
    admin_role = admin_client.get(f"{API}/roles").json()[0]
    r = admin_client.put(f"{API}/roles/{admin_role['id']}", json={"name": "Boss", "permissions": []})
    assert r.status_code == 400
    assert admin_client.delete(f"{API}/roles/{admin_role['id']}").status_code == 400


def test_a_role_in_use_cannot_be_deleted(admin_client):
    role = admin_client.post(f"{API}/roles", json={"name": "Clerk", "permissions": ["records.view"]}).json()
    admin_client.post(f"{API}/users", json={"username": "clerk", "password": "password123", "role_id": role["id"]})
    r = admin_client.delete(f"{API}/roles/{role['id']}")
    assert r.status_code == 409 and "1 user" in r.json()["detail"]


def test_role_changes_apply_at_once(admin_client, db):
    role = admin_client.post(f"{API}/roles", json={"name": "Editor", "permissions": ["pages.view"]}).json()
    user = admin_client.post(f"{API}/users", json={"username": "eddie", "password": "password123", "role_id": role["id"]}).json()
    with TestClient(app, headers={"X-Requested-With": "XMLHttpRequest"}) as c:
        c.cookies.set(settings.cookie_name, create_access_token(db.get(User, user["id"])))
        assert c.get(f"{API}/menus").status_code == 200
        admin_client.put(f"{API}/roles/{role['id']}", json={"name": "Editor", "permissions": ["stats.view"]})
        assert c.get(f"{API}/menus").status_code == 403
        assert c.get(f"{API}/stats").status_code == 200


# ---------------------------------------------------------------- users
def test_admin_creates_a_user_with_role_and_language(admin_client):
    role = admin_client.post(f"{API}/roles", json={"name": "Clerk", "permissions": ["records.view"]}).json()
    r = admin_client.post(f"{API}/users", json={"username": "clerk", "full_name": "Ms Clerk", "password": "password123", "role_id": role["id"], "language": "lo"})
    assert r.status_code == 201, r.text
    u = r.json()
    assert u["role"] == {"id": role["id"], "name": "Clerk", "is_system": False}
    assert u["language"] == "lo" and u["is_active"] is True
    r = admin_client.put(f"{API}/users/{u['id']}", json={"language": None, "is_active": False})
    assert r.json()["language"] is None and r.json()["is_active"] is False
    login = TestClient(app, headers={"X-Requested-With": "XMLHttpRequest"}).post("/api/auth/login", json={"username": "clerk", "password": "password123"})
    assert login.status_code in (401, 403)


def test_a_user_needs_an_existing_role(admin_client):
    assert admin_client.post(f"{API}/users", json={"username": "a", "password": "password123"}).status_code == 422
    assert admin_client.post(f"{API}/users", json={"username": "abc", "password": "password123", "role_id": 999}).status_code == 422


def test_nobody_changes_their_own_role(admin_client):
    me = admin_client.get("/api/auth/me").json()
    role = admin_client.post(f"{API}/roles", json={"name": "Viewer", "permissions": ["pages.view"]}).json()
    r = admin_client.put(f"{API}/users/{me['id']}", json={"role_id": role["id"]})
    assert r.status_code == 400


def test_nobody_hands_out_more_than_they_have(admin_client, client_as, db):
    manager = client_as("users.view", "users.create", "users.edit", "users.delete", "pages.view")
    # Roles: only permissions the manager holds.
    assert manager.post(f"{API}/roles", json={"name": "R1", "permissions": ["records.view"]}).status_code == 403
    small = manager.post(f"{API}/roles", json={"name": "R2", "permissions": ["pages.view"]})
    assert small.status_code == 201
    # Users: only roles within the manager's permissions.
    admin_role_id = admin_client.get(f"{API}/roles").json()[0]["id"]
    assert manager.post(f"{API}/users", json={"username": "boss", "password": "password123", "role_id": admin_role_id}).status_code == 403
    assert manager.post(f"{API}/users", json={"username": "small", "password": "password123", "role_id": small.json()["id"]}).status_code == 201
    # Nor take charge of someone with more permissions (here: an administrator).
    admin_id = admin_client.get("/api/auth/me").json()["id"]
    assert manager.put(f"{API}/users/{admin_id}", json={"is_active": False}).status_code == 403
    assert manager.put(f"{API}/users/{admin_id}", json={"password": "newpassword1"}).status_code == 403
    assert manager.delete(f"{API}/users/{admin_id}").status_code == 403
    # Nor widen a role beyond their own.
    assert manager.put(f"{API}/roles/{small.json()['id']}", json={"name": "R2", "permissions": ["records.view"]}).status_code == 403
    assert db.get(User, admin_id).is_active


def test_users_list_shows_role_and_language(admin_client):
    users = admin_client.get(f"{API}/users").json()
    assert users[0]["role"]["name"] == "Administrator"
    assert "language" in users[0]


def test_permission_catalog_lists_every_menu_in_order(admin_client):
    areas = admin_client.get(f"{API}/permissions").json()
    assert [a["key"] for a in areas][:3] == ["dashboard", "stats", "pages"]
    pages = next(a for a in areas if a["key"] == "pages")
    assert [x["action"] for x in pages["actions"]] == ["view", "create", "edit", "delete"]
    setup = next(a for a in areas if a["key"] == "data_setup")
    assert setup["actions"] == [{"action": "manage", "code": "records.setup"}]


# ---------------------------------------------------------------- upgrading
def test_existing_accounts_become_administrators_once(db):
    old = User(username="old", password_hash="x")
    db.add(old)
    db.commit()
    admin = ensure_roles(db)
    db.refresh(old)
    assert old.role_id == admin.id
    newer = User(username="newer", password_hash="x")
    db.add(newer)
    db.commit()
    ensure_roles(db)
    db.refresh(newer)
    assert newer.role_id is None
    assert db.query(Role).count() == 1


# ---------------------------------------------------------------- translators
@pytest.fixture
def translator(client_as):
    return client_as("translations.view", "translations.edit")


def test_translator_saves_translations_of_menus_only(admin_client, translator):
    menu = admin_client.post(f"{API}/menus", json={"slug": "about", "label": {"en": "About", "lo": ""}}).json()
    body = {k: menu[k] for k in ("slug", "label", "menu_type", "url", "open_in_new_tab", "is_home", "is_visible", "show_in_nav", "meta_description")}
    ok = translator.put(f"{API}/menus/{menu['id']}", json={**body, "label": {"en": "About", "lo": "ກ່ຽວກັບ"}})
    assert ok.status_code == 200, ok.text
    assert translator.put(f"{API}/menus/{menu['id']}", json={**body, "label": {"en": "About us", "lo": "ກ່ຽວກັບ"}}).status_code == 403
    assert translator.put(f"{API}/menus/{menu['id']}", json={**body, "label": {"en": "About", "lo": "ກ່ຽວກັບ"}, "slug": "x"}).status_code == 403
    assert admin_client.get(f"{API}/menus/{menu['id']}").json()["label"] == {"en": "About", "lo": "ກ່ຽວກັບ"}


def test_translator_saves_translations_of_blocks_only(admin_client, translator):
    menu = admin_client.post(f"{API}/menus", json={"slug": "gallery", "label": {"en": "Gallery"}}).json()
    block = admin_client.post(f"{API}/menus/{menu['id']}/blocks", json={"block_type": "activities", "data": {"show": "all", "title": {"en": "Gallery"}}}).json()
    data = block["data"]
    ok = translator.put(f"{API}/blocks/{block['id']}", json={"data": {**data, "title": {"en": "Gallery", "lo": "ຮູບ"}}})
    assert ok.status_code == 200, ok.text
    assert translator.put(f"{API}/blocks/{block['id']}", json={"data": {**data, "title": {"en": "Photos", "lo": "ຮູບ"}}}).status_code == 403
    assert translator.put(f"{API}/blocks/{block['id']}", json={"is_visible": False}).status_code == 403


def test_translator_saves_translations_of_categories_only(admin_client, translator):
    cat = admin_client.post(f"{API}/activity-categories", json={"name": {"en": "Music"}, "color": "rose", "icon": "fa-solid fa-music"}).json()
    body = {"name": {"en": "Music", "lo": "ດົນຕີ"}, "color": "rose", "icon": "fa-solid fa-music"}
    assert translator.put(f"{API}/activity-categories/{cat['id']}", json=body).status_code == 200
    assert translator.put(f"{API}/activity-categories/{cat['id']}", json={**body, "color": "brand"}).status_code == 403


def test_translator_saves_translations_of_settings_only(admin_client, translator):
    current = admin_client.get(f"{API}/settings").json()
    site_name = {**current["site_name"], "lo": "ສອນໄຊ ໃໝ່"}
    assert translator.put(f"{API}/settings", json={**current, "site_name": site_name}).status_code == 200
    assert translator.put(f"{API}/settings", json={**current, "ui_strings": {"lo": {"submit": "ສົ່ງ"}}}).status_code == 200
    assert translator.put(f"{API}/settings", json={**current, "contact_email": "x@example.com"}).status_code == 403
    langs = [*current["languages"], {"code": "th", "name": "ไทย", "short": "TH", "enabled": True}]
    assert translator.put(f"{API}/settings", json={**current, "languages": langs}).status_code == 403


def test_settings_editors_and_language_editors_stay_in_their_part(admin_client, client_as):
    current = admin_client.get(f"{API}/settings").json()
    langs = [*current["languages"], {"code": "th", "name": "ไทย", "short": "TH", "enabled": True}]
    editor = client_as("settings.view", "settings.edit")
    assert editor.put(f"{API}/settings", json={**current, "contact_email": "x@example.com"}).status_code == 200
    current = admin_client.get(f"{API}/settings").json()
    assert editor.put(f"{API}/settings", json={**current, "languages": langs}).status_code == 403

    languages = client_as("languages.view", "languages.edit")
    added = languages.put(f"{API}/settings", json={**current, "languages": langs})
    assert added.status_code == 200, added.text
    current = admin_client.put(f"{API}/settings", json={**added.json(), "ui_strings": {"th": {"submit": "ส่ง"}}}).json()
    # Removing a language also drops its interface translations: that is part of removing it.
    removed = languages.put(f"{API}/settings", json={**current, "languages": current["languages"][:-1]})
    assert removed.status_code == 200, removed.text
    assert languages.put(f"{API}/settings", json={**current, "contact_email": "y@example.com"}).status_code == 403


def test_dashboard_leaves_out_applications_without_permission(admin_client, client_as):
    TestClient(app, headers={"X-Requested-With": "XMLHttpRequest"}).post(
        "/api/public/applications", json={"parent_name": "Parent One", "child_name": "Child", "phone": "020 1234 5678", "grade": "Grade 1"}
    )
    d = client_as("dashboard.view").get(f"{API}/dashboard").json()
    assert d["recent_applications"] == [] and d["applications_total"] is None
    d = client_as("dashboard.view", "applications.view").get(f"{API}/dashboard").json()
    assert d["applications_total"] is not None


def test_translator_saves_translations_of_activities_only(admin_client, translator):
    a = admin_client.post(f"{API}/activities", json={"title": {"en": "Sports day"}, "activity_date": "2026-11-01"}).json()
    ok = translator.put(f"{API}/activities/{a['id']}", json={"title": {"en": "Sports day", "lo": "ວັນກິລາ"}})
    assert ok.status_code == 200, ok.text
    assert translator.put(f"{API}/activities/{a['id']}", json={"title": {"en": "Sport day"}}).status_code == 403
    assert translator.put(f"{API}/activities/{a['id']}", json={"layout": "story"}).status_code == 403
    assert translator.get(f"{API}/activities").status_code == 200


def test_roles_table_from_an_unfinished_upgrade_gets_its_columns(db):
    """A roles table created before is_system existed is repaired on startup, then works."""
    from sqlalchemy import text

    from app.database import engine
    from app.schema_upgrade import upgrade_schema

    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE roles DROP COLUMN IF EXISTS is_system"))
    upgrade_schema(engine)
    upgrade_schema(engine)  # safe to run on every start
    with engine.connect() as conn:
        cols = conn.execute(text("SELECT column_name FROM information_schema.columns WHERE table_name = 'roles'")).scalars().all()
    assert "is_system" in cols
    assert ensure_roles(db).is_system
