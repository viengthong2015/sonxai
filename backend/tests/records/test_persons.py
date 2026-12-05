import itertools

import pytest

from app.records.models import RecordHistory
from records.test_setup_attributes import R, post_attr, post_set, put_set_options
from records.test_setup_forms import put_profile, student

_ids = itertools.count(1)


@pytest.fixture
def setup(admin_client):
    """A Student profile: ID (required, unique), first/last name (title), birth date, grade."""
    c = admin_client
    grades = post_set(c, ["g1", "g2"], code="grades")
    c.put(f"{R}/option-sets/{grades['id']}", json={"code": "grades", "name": {"en": "Grades"}, "options": [
        {"id": grades["options"][0]["id"], "code": "g1", "label": {"en": "Grade 1"}},
        {"id": grades["options"][1]["id"], "code": "g2", "label": {"en": "Grade 2"}},
    ]})
    a = {
        "student_id": post_attr(c, code="student_id", name="Student ID"),
        "first_name": post_attr(c, code="first_name", name="First name"),
        "last_name": post_attr(c, code="last_name", name="Last name"),
        "birth_date": post_attr(c, code="birth_date", name="Date of birth", value_type="date"),
        "grade": post_attr(c, code="grade", name="Grade", value_type="option", option_set_id=grades["id"]),
    }
    t = student(c)
    put_profile(c, t, [
        (a["student_id"], {"required": True, "unique": True, "show_in_list": True, "searchable": True}),
        (a["first_name"], {"is_title": True, "show_in_list": True, "searchable": True}),
        (a["last_name"], {"is_title": True, "searchable": True}),
        (a["birth_date"], {}),
        (a["grade"], {"show_in_list": True}),
    ])
    return {"c": c, "type": t, "attrs": a, "grades": c.get(f"{R}/option-sets/{grades['id']}").json()}


def ID(setup, code):
    return str(setup["attrs"][code]["id"])


def vals(setup, by_code):
    return {ID(setup, k): v for k, v in by_code.items()}


def post_person_raw(setup, by_code):
    return setup["c"].post(f"{R}/person-types/{setup['type']['id']}/persons", json={"values": vals(setup, by_code)})


def new_student(setup, by_code=None):
    by_code = {"student_id": f"STU-{next(_ids)}", **(by_code or {})}
    r = post_person_raw(setup, by_code)
    assert r.status_code == 201, r.text
    return r.json()


def get_person(setup, p):
    return setup["c"].get(f"{R}/persons/{p['id']}").json()


def put_person_raw(setup, pid, by_code, updated_at):
    return setup["c"].put(f"{R}/persons/{pid}", json={"values": vals(setup, by_code), "updated_at": updated_at})


def edit(setup, p, changes):
    current = get_person(setup, p)
    values = {**current["values"], **vals(setup, changes)}
    r = setup["c"].put(f"{R}/persons/{p['id']}", json={"values": values, "updated_at": current["updated_at"]})
    assert r.status_code == 200, r.text
    return r.json()


def list_persons(setup, **params):
    return setup["c"].get(f"{R}/person-types/{setup['type']['id']}/persons", params=params).json()


def archive(setup, p, flag):
    r = setup["c"].post(f"{R}/persons/{p['id']}/archive", json={"archived": flag})
    assert r.status_code == 200, r.text


def ids(listing):
    return [row["id"] for row in listing["items"]]


def test_create_and_get_person(setup):
    p = new_student(setup, {"student_id": "STU-1", "first_name": "Somchai", "last_name": "K"})
    assert p["display_name"] == "Somchai K"
    got = get_person(setup, p)
    assert got["values"][ID(setup, "student_id")] == "STU-1" and got["created_by"] == "Tester"


def test_validation_errors_per_field(setup):
    r = post_person_raw(setup, {"student_id": "STU-9", "birth_date": "05/12/2026"})
    assert r.status_code == 422
    assert r.json()["detail"] == "Some values need attention."
    assert r.json()["errors"][ID(setup, "birth_date")] == "Enter a date as YYYY-MM-DD."


def test_required_profile_field(setup):
    r = post_person_raw(setup, {"first_name": "A"})
    assert r.json()["errors"][ID(setup, "student_id")] == "This field is required."


def test_unknown_attribute_refused(setup):
    r = setup["c"].post(f"{R}/person-types/{setup['type']['id']}/persons", json={"values": {"999999": "x", ID(setup, "student_id"): "S1"}})
    assert r.status_code == 422 and r.json()["errors"]["999999"] == "This field is not on the form."


def test_duplicate_id_normalised(setup):
    new_student(setup, {"student_id": " stu-12"})
    r = post_person_raw(setup, {"student_id": "STU-12"})
    assert r.status_code == 422 and "already used" in r.json()["errors"][ID(setup, "student_id")]


def test_unique_freed_after_change(setup):
    p = new_student(setup, {"student_id": "STU-1"})
    edit(setup, p, {"student_id": "STU-2"})
    assert post_person_raw(setup, {"student_id": "STU-1"}).status_code == 201


def test_stale_save_conflict(setup):
    p = new_student(setup, {"first_name": "A"})
    edit(setup, p, {"first_name": "B"})
    r = put_person_raw(setup, p["id"], {"student_id": "X", "first_name": "C"}, updated_at=p["updated_at"])
    assert r.status_code == 409 and "Someone else changed" in r.json()["detail"]
    assert get_person(setup, p)["values"][ID(setup, "first_name")] == "B"


def test_list_columns_search_filter_paginate(setup):
    for i in range(30):
        new_student(setup, {"first_name": f"Somchai {i}", "grade": "g1" if i % 2 else "g2"})
    page = list_persons(setup)
    assert len(page["items"]) == 25 and page["total"] == 30 and page["pages"] == 2
    assert [c["attribute_id"] for c in page["columns"]] == [int(ID(setup, "student_id")), int(ID(setup, "first_name")), int(ID(setup, "grade"))]
    # Every word must match some searchable field (here: ID, first or last name).
    found = list_persons(setup, q="somchai 2")
    assert found["total"] >= 1
    assert all("2" in row["display_name"] or "2" in row["columns"][ID(setup, "student_id")] for row in found["items"])
    only = new_student(setup, {"first_name": "Khamphoui"})
    assert ids(list_persons(setup, q="KHAMPHOUI")) == [only["id"]]
    g1 = list_persons(setup, **{f"f_{ID(setup, 'grade')}": "g1"})
    assert g1["total"] == 15 and all(row["columns"][ID(setup, "grade")] == "Grade 1" for row in g1["items"])


def test_archive_hides_and_restore(setup):
    p = new_student(setup)
    archive(setup, p, True)
    assert p["id"] not in ids(list_persons(setup)) and p["id"] in ids(list_persons(setup, archived=1))
    archive(setup, p, False)
    assert p["id"] in ids(list_persons(setup))


def test_delete_requires_archive(setup):
    p = new_student(setup)
    r = setup["c"].delete(f"{R}/persons/{p['id']}")
    assert r.status_code == 409 and "Archive" in r.json()["detail"]
    archive(setup, p, True)
    assert setup["c"].delete(f"{R}/persons/{p['id']}").status_code == 204
    assert setup["c"].get(f"{R}/persons/{p['id']}").status_code == 404


def test_delete_frees_unique_and_keeps_bare_history(setup, db):
    p = new_student(setup, {"student_id": "STU-77", "first_name": "A"})
    archive(setup, p, True)
    setup["c"].delete(f"{R}/persons/{p['id']}")
    rows = db.query(RecordHistory).filter_by(person_id=p["id"]).order_by(RecordHistory.id).all()
    assert rows[-1].action == "delete" and all(not r.changes for r in rows)
    assert post_person_raw(setup, {"student_id": "STU-77"}).status_code == 201


def test_history_records_changes(setup):
    p = new_student(setup, {"first_name": "A"})
    edit(setup, p, {"first_name": "B"})
    h = setup["c"].get(f"{R}/persons/{p['id']}/history").json()
    assert h[0]["action"] == "update" and h[0]["changes"][ID(setup, "first_name")] == ["A", "B"] and h[0]["user"] == "Tester"
    assert h[-1]["action"] == "create"


def test_inactive_option_kept_on_resave(setup):
    p = new_student(setup, {"grade": "g2"})
    put_set_options(setup["c"], setup["grades"], [("g1", True), ("g2", False)])
    edit(setup, p, {"first_name": "New name"})
    assert get_person(setup, p)["values"][ID(setup, "grade")] == "g2"
    r = post_person_raw(setup, {"grade": "g2"})
    assert r.status_code == 422


def test_person_of_unknown_type(setup):
    assert setup["c"].get(f"{R}/person-types/99999/persons").status_code == 404
