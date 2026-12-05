import pytest

from app.records.validation import AttributeSpec, display_value, unique_key, validate_value, validate_values


def spec(value_type, rules=None, id=1, codes=None, active=None):
    return AttributeSpec(id=id, value_type=value_type, rules=rules or {}, option_codes=codes, active_option_codes=active if active is not None else codes)


def raises(value_type, raw, message, rules=None):
    with pytest.raises(ValueError) as e:
        validate_value(spec(value_type, rules), raw)
    assert str(e.value) == message


def test_integer():
    assert validate_value(spec("integer"), " 42 ") == 42
    raises("integer", "4.5", "Enter a whole number.")


def test_integer_rules():
    raises("integer", "-1", "Enter a number of at least 0.", {"min": 0})


def test_number_rules():
    assert validate_value(spec("number", {"min": 0, "max": 10, "decimals": 1}), "3.25") == 3.3
    raises("number", "11", "Enter a number up to 10.", {"max": 10})
    raises("number", "abc", "Enter a number.")


def test_date():
    assert validate_value(spec("date"), "2026-12-05") == "2026-12-05"
    raises("date", "05/12/2026", "Enter a date as YYYY-MM-DD.")
    raises("date", "2999-01-01", "The date cannot be in the future.", {"not_future": True})
    raises("date", "2000-01-01", "The date must be on or after 2010-01-01.", {"min_date": "2010-01-01"})


def test_email():
    assert validate_value(spec("email"), " Somchai@School.LA ") == "somchai@school.la"
    raises("email", "no-at-sign", "Enter a valid email address.")


def test_phone():
    assert validate_value(spec("phone"), "+856 20 5555 1234") == "+856 20 5555 1234"
    raises("phone", "abc123", "Enter a phone number (7–15 digits).")
    raises("phone", "123", "Enter a phone number (7–15 digits).")


def test_text_max_length():
    raises("text", "x" * 256, "Use at most 255 characters.")
    assert validate_value(spec("text"), "  Somchai  ") == "Somchai"


def test_long_text_default_limit():
    assert len(validate_value(spec("long_text"), "x" * 5000)) == 5000
    raises("long_text", "x" * 5001, "Use at most 5000 characters.")


def test_yes_no():
    assert validate_value(spec("yes_no"), True) is True
    assert validate_value(spec("yes_no"), "false") is False
    raises("yes_no", "maybe", "Choose Yes or No.")


def test_option_active_only():
    s = spec("option", codes={"g1", "g2"}, active={"g1"})
    assert validate_value(s, "g1") == "g1"
    with pytest.raises(ValueError, match="Choose one of the listed options."):
        validate_value(s, "g2")


def test_multi_option():
    s = spec("multi_option", codes={"a", "b"})
    assert validate_value(s, ["b", "a", "b"]) == ["a", "b"]
    with pytest.raises(ValueError, match="Choose one of the listed options."):
        validate_value(s, ["a", "zzz"])


def test_empty_is_none():
    assert validate_value(spec("text"), "   ") is None
    assert validate_value(spec("multi_option", codes={"a"}), []) is None


def test_validate_values_required_and_unknown():
    clean, errors = validate_values({"1": spec("text", id=1)}, {"1": "", "99": "x"}, required={"1"})
    assert errors == {"1": "This field is required.", "99": "This field is not on the form."}
    assert clean == {}


def test_validate_values_keeps_inactive_previous_option():
    s = spec("option", codes={"g1", "g2"}, active={"g1"})
    clean, errors = validate_values({"1": s}, {"1": "g2"}, required=set(), previous={"1": "g2"})
    assert errors == {} and clean == {"1": "g2"}


def test_unique_key_normalises():
    assert unique_key(spec("text"), " STU-12 ") == unique_key(spec("text"), "stu-12")


def test_display_value():
    assert display_value(spec("option"), "g1", {"g1": "Grade 1"}) == "Grade 1"
    assert display_value(spec("multi_option"), ["a", "b"], {"a": "Art", "b": "Ball"}) == "Art, Ball"
    assert display_value(spec("yes_no"), True, {}) == "Yes"
    assert display_value(spec("text"), None, {}) == ""
