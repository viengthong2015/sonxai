from datetime import date

from app.records.models import Entry, Person
from app.records.structure import dataset_specs, profile_specs
from records.test_setup_attributes import R, post_attr, post_set

FLAGS = ("required", "unique", "show_in_list", "searchable", "is_title")


def post_type_raw(c, code, name):
    return c.post(f"{R}/person-types", json={"code": code, "name": {"en": name}, "icon": "fa-solid fa-user"})


def types(c):
    return c.get(f"{R}/person-types").json()


def student(c):
    return next(t for t in types(c) if t["code"] == "student")


def attrs(c, n, prefix="a"):
    return [post_attr(c, code=f"{prefix}{i}", name=f"Attr {i}") for i in range(n)]


def put_profile_raw(c, t, items):
    body = [{"attribute_id": a["id"], **{f: bool(flags.get(f)) for f in FLAGS}} for a, flags in items]
    return c.put(f"{R}/person-types/{t['id']}/profile", json=body)


def put_profile(c, t, items):
    r = put_profile_raw(c, t, items)
    assert r.status_code == 200, r.text
    return r.json()


def dataset_body(c, sections, repeat="once", person_type=None, code="health_check"):
    pt = person_type or student(c)
    return {
        "code": code,
        "name": {"en": "Health check"},
        "description": {},
        "person_type_id": pt["id"],
        "repeat": repeat,
        "is_active": True,
        "sections": [{"title": {"en": title}, "fields": [{"attribute_id": a["id"], "required": False, "help": {}} for a in fields]} for title, fields in sections],
    }


def post_dataset_raw(c, sections, **kw):
    return c.post(f"{R}/datasets", json=dataset_body(c, sections, **kw))


def post_dataset(c, sections, **kw):
    r = post_dataset_raw(c, sections, **kw)
    assert r.status_code == 201, r.text
    return r.json()


def dataset_with_entry(c, db):
    (a,) = attrs(c, 1, prefix="w")
    d = post_dataset(c, [("Main", [a])])
    p = Person(person_type_id=d["person_type_id"], values={})
    db.add(p)
    db.flush()
    db.add(Entry(person_id=p.id, dataset_id=d["id"], entry_date=date(2026, 12, 1), values={}))
    db.commit()
    return d


def test_person_types_seeded(admin_client):
    assert [t["code"] for t in types(admin_client)] == ["student", "teacher"]
    assert student(admin_client)["name"]["en"] == "Student"


def test_add_and_rename_person_type(admin_client):
    r = post_type_raw(admin_client, "parent", "Parent")
    assert r.status_code == 201
    t = r.json()
    r = admin_client.put(f"{R}/person-types/{t['id']}", json={"code": "parent", "name": {"en": "Parent / guardian"}, "icon": "fa-solid fa-user"})
    assert r.json()["name"]["en"] == "Parent / guardian"


def test_profile_order_and_flags(admin_client):
    t = student(admin_client)
    a, b = attrs(admin_client, 2)
    p = put_profile(admin_client, t, [(b, {"is_title": True}), (a, {"unique": True, "required": True})])
    assert [x["attribute_id"] for x in p] == [b["id"], a["id"]]
    assert p[1]["unique"] and p[1]["required"] and p[0]["is_title"]
    assert admin_client.get(f"{R}/person-types/{t['id']}/profile").json() == p


def test_profile_rejects_archived_attribute(admin_client):
    t = student(admin_client)
    (a,) = attrs(admin_client, 1)
    admin_client.post(f"{R}/attributes/{a['id']}/archive", json={"archived": True})
    assert put_profile_raw(admin_client, t, [(a, {})]).status_code == 422


def test_profile_rejects_duplicate_attribute(admin_client):
    t = student(admin_client)
    (a,) = attrs(admin_client, 1)
    assert put_profile_raw(admin_client, t, [(a, {}), (a, {})]).status_code == 422


def test_unique_only_for_single_values(admin_client):
    t = student(admin_client)
    s = post_set(admin_client, ["x", "y"])
    m = post_attr(admin_client, code="hobbies", name="Hobbies", value_type="multi_option", option_set_id=s["id"])
    assert put_profile_raw(admin_client, t, [(m, {"unique": True})]).status_code == 422


def test_form_structure_roundtrip(admin_client):
    a1, a2, a3 = attrs(admin_client, 3)
    d = post_dataset(admin_client, [("Health", [a1, a2]), ("Notes", [a3])], repeat="many")
    assert [len(s["fields"]) for s in d["sections"]] == [2, 1] and d["repeat"] == "many"
    assert d["sections"][0]["fields"][1]["attribute_id"] == a2["id"]
    got = admin_client.get(f"{R}/datasets/{d['id']}").json()
    assert got["sections"][1]["title"]["en"] == "Notes"


def test_form_update_reorders(admin_client):
    a1, a2 = attrs(admin_client, 2)
    d = post_dataset(admin_client, [("A", [a1, a2])])
    body = dataset_body(admin_client, [("B", [a2]), ("A", [a1])])
    r = admin_client.put(f"{R}/datasets/{d['id']}", json=body).json()
    assert [s["title"]["en"] for s in r["sections"]] == ["B", "A"]


def test_form_attribute_twice_refused(admin_client):
    (a1,) = attrs(admin_client, 1)
    assert post_dataset_raw(admin_client, [("A", [a1, a1])]).status_code == 422


def test_form_repeat_values(admin_client):
    (a1,) = attrs(admin_client, 1)
    assert post_dataset_raw(admin_client, [("A", [a1])], repeat="weekly").status_code == 422


def test_delete_form_with_entries_refused(admin_client, db):
    d = dataset_with_entry(admin_client, db)
    r = admin_client.delete(f"{R}/datasets/{d['id']}")
    assert r.status_code == 409 and "Turn the form off" in r.json()["detail"]


def test_delete_empty_form(admin_client):
    (a1,) = attrs(admin_client, 1)
    d = post_dataset(admin_client, [("A", [a1])])
    assert admin_client.delete(f"{R}/datasets/{d['id']}").status_code == 204


def test_delete_person_type_with_persons_refused(admin_client, db):
    t = student(admin_client)
    db.add(Person(person_type_id=t["id"], values={}))
    db.commit()
    assert admin_client.delete(f"{R}/person-types/{t['id']}").status_code == 409


def test_profile_specs(admin_client, db):
    t = student(admin_client)
    a, b = attrs(admin_client, 2)
    put_profile(admin_client, t, [(a, {"required": True, "unique": True}), (b, {})])
    specs, required, unique = profile_specs(db, t["id"])
    assert list(specs) == [str(a["id"]), str(b["id"])] and required == {str(a["id"])} and unique == {str(a["id"])}


def test_dataset_specs(admin_client, db):
    a1, a2 = attrs(admin_client, 2)
    body = dataset_body(admin_client, [("A", [a1, a2])])
    body["sections"][0]["fields"][0]["required"] = True
    d = admin_client.post(f"{R}/datasets", json=body).json()
    specs, required = dataset_specs(db, d["id"])
    assert list(specs) == [str(a1["id"]), str(a2["id"])] and required == {str(a1["id"])}
