"""Findings from the final review of the records feature, each pinned by a test."""
from app.records.models import UniqueValue
from records.test_persons import ID, edit, get_person, new_student, post_person_raw, setup  # noqa: F401
from records.test_setup_attributes import R, post_attr
from records.test_setup_forms import FLAGS, attrs, dataset_body, put_profile, student


# C1: a profile can be saved again after its first save.
def test_profile_can_be_saved_again(admin_client):
    c = admin_client
    t = student(c)
    a, b = attrs(c, 2)
    put_profile(c, t, [(a, {})])
    out = put_profile(c, t, [(a, {"required": True}), (b, {})])
    assert [(i["attribute_id"], i["required"]) for i in out] == [(a["id"], True), (b["id"], False)]
    out = put_profile(c, t, [(b, {}), (a, {})])  # reorder
    assert [i["attribute_id"] for i in out] == [b["id"], a["id"]]


# I1: signing in (and changing the password) returns the permissions the screens rely on.
def test_login_and_password_change_return_permissions(admin_client):
    c = admin_client
    r = c.post("/api/auth/login", json={"username": "tester", "password": "password123"})
    assert r.status_code == 200 and r.json()["permissions"] == ["*"]
    r = c.post("/api/auth/change-password", json={"current_password": "password123", "new_password": "password456"})
    assert r.status_code == 200 and r.json()["permissions"] == ["*"]


# I3: two staff creating the same ID at the same moment: the loser gets the field error, not a 500.
def test_simultaneous_duplicate_create_gets_field_error(setup, monkeypatch):
    new_student(setup, {"student_id": "STU-77"})
    # The pre-check runs before the other request has committed, so it sees nothing; the
    # database constraint stops the duplicate, and the check after that sees the winner.
    from app.records import service
    real, calls = service._unique_errors, []

    def blind_first(*a, **k):
        calls.append(1)
        return {} if len(calls) == 1 else real(*a, **k)

    monkeypatch.setattr(service, "_unique_errors", blind_first)
    r = post_person_raw(setup, {"student_id": "stu-77"})
    assert r.status_code == 422, r.text
    assert r.json()["errors"] == {ID(setup, "student_id"): "This value is already used by another record."}


def _profile_items(setup):
    return setup["c"].get(f"{R}/person-types/{setup['type']['id']}/profile").json()


def _put_items(setup, items):
    body = [{"attribute_id": i["attribute_id"], **{f: i[f] for f in FLAGS}} for i in items]
    return setup["c"].put(f"{R}/person-types/{setup['type']['id']}/profile", json=body)


def _set_flag(setup, code, flag, value):
    items = _profile_items(setup)
    for i in items:
        if i["attribute_id"] == setup["attrs"][code]["id"]:
            i[flag] = value
    return _put_items(setup, items)


# I4: switching Unique on checks the values people already have, and keeps them unique from then on.
def test_turning_unique_on_refuses_existing_duplicates(setup):
    new_student(setup, {"first_name": "Noy"})
    new_student(setup, {"first_name": "noy "})
    r = _set_flag(setup, "first_name", "unique", True)
    assert r.status_code == 409, r.text
    assert "First name" in r.json()["detail"]


def test_turning_unique_on_covers_existing_values(setup, db):
    a = new_student(setup, {"first_name": "Khamla"})
    new_student(setup)  # no first name: nothing to keep unique
    assert _set_flag(setup, "first_name", "unique", True).status_code == 200
    r = post_person_raw(setup, {"student_id": "STU-NEW", "first_name": "KHAMLA"})
    assert r.status_code == 422 and ID(setup, "first_name") in r.json()["errors"]
    edit(setup, a, {"last_name": "Keo"})  # the existing person keeps their own value
    # Switching it off again frees the values.
    assert _set_flag(setup, "first_name", "unique", False).status_code == 200
    assert db.query(UniqueValue).filter_by(attribute_id=setup["attrs"]["first_name"]["id"]).count() == 0
    assert post_person_raw(setup, {"student_id": "STU-NEW", "first_name": "KHAMLA"}).status_code == 201


# I5: archiving an attribute hides it from forms (not validated, not required); values stay;
# profiles and forms that hold it still save; restoring brings it back with its flags.
def test_archived_attribute_hidden_but_kept(setup):
    c = setup["c"]
    nick = post_attr(c, code="nickname", name="Nickname")
    items = _profile_items(setup) + [{"attribute_id": nick["id"], **{f: f == "required" for f in FLAGS}}]
    assert _put_items(setup, items).status_code == 200
    persons = f"{R}/person-types/{setup['type']['id']}/persons"
    p = c.post(persons, json={"values": {ID(setup, "student_id"): "STU-N1", str(nick["id"]): "Bee"}}).json()
    form = c.post(f"{R}/datasets", json=dataset_body(c, [("Main", [nick, setup["attrs"]["birth_date"]])])).json()

    assert c.post(f"{R}/attributes/{nick['id']}/archive", json={"archived": True}).status_code == 200

    # Still listed (flagged archived) so setup screens can show it, but no longer required.
    item = next(i for i in _profile_items(setup) if i["attribute_id"] == nick["id"])
    assert item["attribute"]["is_archived"] is True
    assert c.post(persons, json={"values": {ID(setup, "student_id"): "STU-N2"}}).status_code == 201
    # Re-saving a person keeps the hidden value.
    got = get_person(setup, p)
    r = c.put(f"{R}/persons/{p['id']}", json={"values": got["values"], "updated_at": got["updated_at"]})
    assert r.status_code == 200, r.text
    assert r.json()["values"][str(nick["id"])] == "Bee"

    # The profile and the form that hold it still save.
    assert _put_items(setup, _profile_items(setup)).status_code == 200
    assert c.put(f"{R}/datasets/{form['id']}", json=dataset_body(c, [("Main", [nick, setup["attrs"]["birth_date"]])])).status_code == 200
    # An entry no longer needs or accepts a value for it.
    e = c.post(f"{R}/persons/{p['id']}/entries", json={"dataset_id": form["id"], "values": {ID(setup, "birth_date"): "2018-01-02"}})
    assert e.status_code == 201, e.text

    # Restoring brings it back as it was: required again.
    assert c.post(f"{R}/attributes/{nick['id']}/archive", json={"archived": False}).status_code == 200
    assert c.post(persons, json={"values": {ID(setup, "student_id"): "STU-N3"}}).status_code == 422

    # Adding an archived attribute to a profile it is not on is still refused.
    other = post_attr(c, code="other_nick", name="Other")
    c.post(f"{R}/attributes/{other['id']}/archive", json={"archived": True})
    assert _put_items(setup, _profile_items(setup) + [{"attribute_id": other["id"], **{f: False for f in FLAGS}}]).status_code == 422
