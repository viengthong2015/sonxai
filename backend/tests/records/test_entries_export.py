import csv
import io

import pytest

from records.test_persons import ID, new_student, setup  # noqa: F401  (fixture)
from records.test_setup_attributes import R, post_attr
from records.test_setup_forms import post_dataset, types


@pytest.fixture
def form(setup):  # noqa: F811
    """A Health check form for students with Weight (number, required) and Note."""
    c = setup["c"]
    weight = post_attr(c, code="weight", name="Weight (kg)", value_type="number", rules={"min": 0, "max": 200, "decimals": 1})
    note = post_attr(c, code="note", name="Note", value_type="long_text")
    setup["attrs"].update({"weight": weight, "note": note})
    return weight, note


def make_form(setup, repeat, code="health_check", person_type=None):
    c = setup["c"]
    weight, note = setup["attrs"]["weight"], setup["attrs"]["note"]
    d = post_dataset(c, [("Measurements", [weight, note])], repeat=repeat, person_type=person_type, code=code)
    body = c.get(f"{R}/datasets/{d['id']}").json()
    payload = {k: body[k] for k in ("code", "name", "description", "person_type_id", "repeat", "is_active")}
    payload["sections"] = [{"title": s["title"], "fields": [{"attribute_id": f["attribute_id"], "required": f["attribute_id"] == weight["id"], "help": {}} for f in s["fields"]]} for s in body["sections"]]
    return c.put(f"{R}/datasets/{d['id']}", json=payload).json()


def add_entry_raw(setup, p, d, by_code, entry_date=None):
    body = {"dataset_id": d["id"], "values": {ID(setup, k): v for k, v in by_code.items()}}
    if entry_date:
        body["entry_date"] = entry_date
    return setup["c"].post(f"{R}/persons/{p['id']}/entries", json=body)


def add_entry(setup, p, d, by_code, entry_date=None):
    r = add_entry_raw(setup, p, d, by_code, entry_date)
    assert r.status_code == 201, r.text
    return r.json()


def entries(setup, p, d):
    return setup["c"].get(f"{R}/persons/{p['id']}/entries", params={"dataset_id": d["id"]}).json()


def test_once_form_single_entry(setup, form):
    p = new_student(setup)
    d = make_form(setup, "once")
    add_entry(setup, p, d, {"weight": "21"})
    r = add_entry_raw(setup, p, d, {"weight": "22"})
    assert r.status_code == 409 and "already filled in" in r.json()["detail"]


def test_many_form_dated_entries(setup, form):
    p = new_student(setup)
    d = make_form(setup, "many")
    add_entry(setup, p, d, {"weight": "21.54"}, entry_date="2026-06-01")
    add_entry(setup, p, d, {"weight": "22"}, entry_date="2026-12-01")
    got = entries(setup, p, d)
    assert [e["entry_date"] for e in got] == ["2026-12-01", "2026-06-01"]
    assert got[1]["values"][ID(setup, "weight")] == 21.5


def test_entry_validation_and_required(setup, form):
    p = new_student(setup)
    d = make_form(setup, "many")
    r = add_entry_raw(setup, p, d, {"note": "fine"})
    assert r.status_code == 422 and r.json()["errors"][ID(setup, "weight")] == "This field is required."
    r = add_entry_raw(setup, p, d, {"weight": "300"})
    assert r.json()["errors"][ID(setup, "weight")] == "Enter a number up to 200."


def test_entry_for_other_person_type_refused(setup, form):
    p = new_student(setup)
    teacher = next(t for t in types(setup["c"]) if t["code"] == "teacher")
    d = make_form(setup, "many", code="teacher_form", person_type=teacher)
    r = add_entry_raw(setup, p, d, {"weight": "60"})
    assert r.status_code == 422 and r.json()["detail"] == "This form is not for this kind of person."


def test_edit_entry_and_stale_save(setup, form):
    p = new_student(setup)
    d = make_form(setup, "many")
    e = add_entry(setup, p, d, {"weight": "20"})
    body = {"values": {ID(setup, "weight"): "21"}, "updated_at": e["updated_at"], "entry_date": e["entry_date"]}
    assert setup["c"].put(f"{R}/entries/{e['id']}", json=body).status_code == 200
    r = setup["c"].put(f"{R}/entries/{e['id']}", json=body)
    assert r.status_code == 409 and "Someone else changed" in r.json()["detail"]


def test_delete_entry_records_history(setup, form):
    p = new_student(setup)
    d = make_form(setup, "many")
    e = add_entry(setup, p, d, {"weight": "20"})
    assert setup["c"].delete(f"{R}/entries/{e['id']}").status_code == 204
    h = setup["c"].get(f"{R}/persons/{p['id']}/history").json()
    assert h[0]["kind"] == "entry" and h[0]["action"] == "delete"


def test_inactive_form_refuses_new_entries(setup, form):
    p = new_student(setup)
    d = make_form(setup, "many")
    body = setup["c"].get(f"{R}/datasets/{d['id']}").json()
    payload = {k: body[k] for k in ("code", "name", "description", "person_type_id", "repeat")}
    payload["is_active"] = False
    payload["sections"] = [{"title": s["title"], "fields": [{"attribute_id": f["attribute_id"], "required": f["required"], "help": {}} for f in s["fields"]]} for s in body["sections"]]
    setup["c"].put(f"{R}/datasets/{d['id']}", json=payload)
    r = add_entry_raw(setup, p, d, {"weight": "20"})
    assert r.status_code == 409 and r.json()["detail"] == "This form is turned off."


def test_person_lists_its_forms(setup, form):
    p = new_student(setup)
    d = make_form(setup, "many")
    add_entry(setup, p, d, {"weight": "20"}, entry_date="2026-11-01")
    forms = setup["c"].get(f"{R}/persons/{p['id']}").json()["forms"]
    assert forms == [{"dataset_id": d["id"], "name": d["name"], "repeat": "many", "entries": 1, "last_entry_date": "2026-11-01"}]


def _rows(response):
    assert response.content.startswith(b"\xef\xbb\xbf")
    return list(csv.reader(io.StringIO(response.content.decode("utf-8-sig"))))


def test_profile_export_csv(setup):
    new_student(setup, {"student_id": "STU-1", "first_name": "=HYPERLINK(1)", "last_name": "ສົມໃຈ", "grade": "g1"})
    r = setup["c"].get(f"{R}/person-types/{setup['type']['id']}/export.csv")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    rows = _rows(r)
    assert rows[0][:5] == ["Student ID", "First name", "Last name", "Date of birth", "Grade"]
    assert rows[1][:5] == ["STU-1", "'=HYPERLINK(1)", "ສົມໃຈ", "", "Grade 1"]


def test_dataset_export_csv(setup, form):
    p = new_student(setup, {"student_id": "STU-5", "first_name": "Noy"})
    d = make_form(setup, "many")
    add_entry(setup, p, d, {"weight": "20", "note": "+fine"}, entry_date="2026-11-01")
    rows = _rows(setup["c"].get(f"{R}/datasets/{d['id']}/export.csv"))
    assert rows[0] == ["Person", "Student ID", "Date", "Weight (kg)", "Note"]
    assert rows[1] == ["Noy", "STU-5", "2026-11-01", "20", "'+fine"]
