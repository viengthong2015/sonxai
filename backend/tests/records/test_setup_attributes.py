from app.records.models import Person, PersonType

R = "/api/admin/records"


def post_attr_raw(c, code="student_id", name="Student ID", value_type="text", **extra):
    return c.post(f"{R}/attributes", json={"code": code, "name": {"en": name}, "value_type": value_type, **extra})


def post_attr(c, **kw):
    r = post_attr_raw(c, **kw)
    assert r.status_code == 201, r.text
    return r.json()


def put_attr(c, a, **changes):
    body = {k: a[k] for k in ("code", "name", "description", "value_type", "option_set_id", "rules")}
    body.update(changes)
    return c.put(f"{R}/attributes/{a['id']}", json=body)


def post_set(c, codes, code="grades"):
    r = c.post(f"{R}/option-sets", json={"code": code, "name": {"en": "Grades"}, "options": [{"code": x, "label": {"en": x.upper()}} for x in codes]})
    assert r.status_code == 201, r.text
    return r.json()


def put_set_options(c, s, options):
    """options: list of (code, is_active)."""
    by_code = {o["code"]: o for o in s["options"]}
    body = {"code": s["code"], "name": s["name"], "options": [
        {**({"id": by_code[code]["id"]} if code in by_code else {}), "code": code, "label": {"en": code.upper()}, "is_active": active}
        for code, active in options
    ]}
    return c.put(f"{R}/option-sets/{s['id']}", json=body)


def put_set(c, s, codes):
    r = put_set_options(c, s, [(x, True) for x in codes])
    return r.json() if r.status_code == 200 else r


def person_with(db, values):
    t = db.query(PersonType).filter_by(code="test").first()
    if t is None:
        t = PersonType(code="test", name={"en": "Test"}, icon="fa-solid fa-user", sort_order=99)
        db.add(t)
        db.flush()
    db.add(Person(person_type_id=t.id, values=values))
    db.commit()


def attr_with_value(c, db):
    a = post_attr(c)
    person_with(db, {str(a["id"]): "x"})
    return a


def used_option(c, db, code="g2"):
    s = post_set(c, ["g1", "g2"])
    a = post_attr(c, code="grade", name="Grade", value_type="option", option_set_id=s["id"])
    person_with(db, {str(a["id"]): code})
    return s, a


def test_create_attribute(admin_client):
    a = post_attr(admin_client, code="student_id", name="Student ID", value_type="text")
    assert a["usage"] == {"profiles": 0, "forms": 0, "values": False}
    assert a["value_type"] == "text" and a["is_archived"] is False


def test_attribute_code_rules(admin_client):
    assert post_attr_raw(admin_client, code="Student ID").status_code == 422
    assert post_attr_raw(admin_client, code="student_id").status_code == 201
    r = post_attr_raw(admin_client, code="student_id")
    assert r.status_code == 409 and "already" in r.json()["detail"]


def test_unknown_value_type_rejected(admin_client):
    assert post_attr_raw(admin_client, value_type="color").status_code == 422


def test_option_type_needs_option_set(admin_client):
    assert post_attr_raw(admin_client, code="grade", value_type="option").status_code == 422


def test_type_change_refused_when_values_exist(admin_client, db):
    a = attr_with_value(admin_client, db)
    r = put_attr(admin_client, a, value_type="integer")
    assert r.status_code == 409 and "already" in r.json()["detail"]


def test_code_change_refused_when_values_exist(admin_client, db):
    a = attr_with_value(admin_client, db)
    assert put_attr(admin_client, a, code="learner_id").status_code == 409


def test_type_change_allowed_without_values(admin_client):
    a = post_attr(admin_client)
    assert put_attr(admin_client, a, value_type="integer").json()["value_type"] == "integer"


def test_rename_allowed_when_values_exist(admin_client, db):
    a = attr_with_value(admin_client, db)
    r = put_attr(admin_client, a, name={"en": "Learner ID"})
    assert r.status_code == 200 and r.json()["name"]["en"] == "Learner ID" and r.json()["usage"]["values"] is True


def test_delete_attribute_in_use_refused(admin_client, db):
    a = attr_with_value(admin_client, db)
    assert admin_client.delete(f"{R}/attributes/{a['id']}").status_code == 409


def test_delete_unused_attribute(admin_client):
    a = post_attr(admin_client)
    assert admin_client.delete(f"{R}/attributes/{a['id']}").status_code == 204


def test_archive_and_restore(admin_client):
    a = post_attr(admin_client)
    assert admin_client.post(f"{R}/attributes/{a['id']}/archive", json={"archived": True}).json()["is_archived"] is True
    assert admin_client.post(f"{R}/attributes/{a['id']}/archive", json={"archived": False}).json()["is_archived"] is False


def test_rules_validated_by_type(admin_client):
    assert post_attr_raw(admin_client, value_type="integer", rules={"min": 5, "max": 1}).status_code == 422
    assert post_attr_raw(admin_client, code="age", value_type="integer", rules={"min": 0, "max": 120}).status_code == 201


def test_option_set_crud_and_order(admin_client):
    s = post_set(admin_client, ["g1", "g2", "g3"])
    s = put_set(admin_client, s, ["g3", "g1", "g2"])
    assert [o["code"] for o in s["options"]] == ["g3", "g1", "g2"]


def test_option_codes_unique_in_set(admin_client):
    r = admin_client.post(f"{R}/option-sets", json={"code": "x", "name": {"en": "X"}, "options": [{"code": "a", "label": {"en": "A"}}, {"code": "a", "label": {"en": "A2"}}]})
    assert r.status_code == 422


def test_removing_used_option_refused(admin_client, db):
    s, _ = used_option(admin_client, db, code="g2")
    r = put_set(admin_client, s, ["g1"])
    assert r.status_code == 409 and "deactivate" in r.json()["detail"].lower()


def test_deactivate_used_option(admin_client, db):
    s, _ = used_option(admin_client, db, code="g2")
    r = put_set_options(admin_client, s, [("g1", True), ("g2", False)])
    assert r.status_code == 200 and [o["is_active"] for o in r.json()["options"]] == [True, False]


def test_delete_option_set_in_use_refused(admin_client, db):
    s, _ = used_option(admin_client, db)
    assert admin_client.delete(f"{R}/option-sets/{s['id']}").status_code == 409


def test_me_lists_permissions(admin_client):
    assert admin_client.get("/api/auth/me").json()["permissions"] == ["*"]


def test_setup_requires_login(client):
    assert client.get(f"{R}/attributes").status_code == 401


def test_require_uses_authorize(admin_client, monkeypatch):
    monkeypatch.setattr("app.records.permissions.authorize", lambda *a, **k: False)
    r = admin_client.get(f"{R}/attributes")
    assert r.status_code == 403 and r.json()["detail"] == "You do not have permission to do this."
