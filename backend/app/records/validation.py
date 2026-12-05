"""Checks and normalises every record value against its attribute's type and rules.

The server is the authority: the admin screens mirror these rules for instant feedback, but a
value only reaches the database after passing here. Messages are shown to staff as written.
"""
import math
import re
from dataclasses import dataclass, field
from datetime import date
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

VALUE_TYPES = ("text", "long_text", "integer", "number", "date", "email", "phone", "yes_no", "option", "multi_option")
OPTION_TYPES = ("option", "multi_option")
DEFAULT_MAX_LENGTH = {"text": 255, "long_text": 5000}

_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PHONE_ALLOWED = re.compile(r"^\+?[0-9 ()\-]+$")
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_TRUE = {"true", "1", "yes", "on"}
_FALSE = {"false", "0", "no", "off"}


@dataclass
class AttributeSpec:
    id: int
    value_type: str
    rules: dict = field(default_factory=dict)
    option_codes: set[str] | None = None  # every code of the option set (also inactive)
    active_option_codes: set[str] | None = None  # codes that may be chosen for new input


def _is_empty(raw: Any) -> bool:
    return raw is None or (isinstance(raw, str) and not raw.strip()) or (isinstance(raw, (list, tuple)) and not raw)


def _fmt(n: Any) -> str:
    return str(int(n)) if isinstance(n, (int, float)) and float(n).is_integer() else str(n)


def _check_range(value: float, rules: dict) -> None:
    if rules.get("min") is not None and value < rules["min"]:
        raise ValueError(f"Enter a number of at least {_fmt(rules['min'])}.")
    if rules.get("max") is not None and value > rules["max"]:
        raise ValueError(f"Enter a number up to {_fmt(rules['max'])}.")


def _text(spec: AttributeSpec, raw: Any) -> str:
    value = str(raw).strip()
    limit = int(spec.rules.get("max_length") or DEFAULT_MAX_LENGTH[spec.value_type])
    if len(value) > limit:
        raise ValueError(f"Use at most {limit} characters.")
    return value


def _integer(spec: AttributeSpec, raw: Any) -> int:
    if isinstance(raw, bool):
        raise ValueError("Enter a whole number.")
    text = str(raw).strip()
    if not re.fullmatch(r"[+-]?\d+", text):
        raise ValueError("Enter a whole number.")
    value = int(text)
    _check_range(value, spec.rules)
    return value


def _number(spec: AttributeSpec, raw: Any) -> float | int:
    if isinstance(raw, bool):
        raise ValueError("Enter a number.")
    try:
        value = Decimal(str(raw).strip().replace(",", "."))
    except InvalidOperation as e:
        raise ValueError("Enter a number.") from e
    if not value.is_finite():
        raise ValueError("Enter a number.")
    decimals = spec.rules.get("decimals")
    if decimals is not None:
        value = value.quantize(Decimal(1).scaleb(-int(decimals)), rounding=ROUND_HALF_UP)
    result = float(value)
    if math.isinf(result):
        raise ValueError("Enter a number.")
    _check_range(result, spec.rules)
    return int(result) if result.is_integer() and decimals in (None, 0) else result


def _date(spec: AttributeSpec, raw: Any) -> str:
    text = str(raw).strip()
    try:
        if not _DATE.match(text):
            raise ValueError
        value = date.fromisoformat(text)
    except ValueError as e:
        raise ValueError("Enter a date as YYYY-MM-DD.") from e
    if spec.rules.get("not_future") and value > date.today():
        raise ValueError("The date cannot be in the future.")
    if spec.rules.get("min_date") and text < spec.rules["min_date"]:
        raise ValueError(f"The date must be on or after {spec.rules['min_date']}.")
    if spec.rules.get("max_date") and text > spec.rules["max_date"]:
        raise ValueError(f"The date must be on or before {spec.rules['max_date']}.")
    return text


def _email(spec: AttributeSpec, raw: Any) -> str:
    value = str(raw).strip().lower()
    if len(value) > 254 or not _EMAIL.match(value):
        raise ValueError("Enter a valid email address.")
    return value


def _phone(spec: AttributeSpec, raw: Any) -> str:
    value = " ".join(str(raw).split())
    digits = re.sub(r"\D", "", value)
    if not _PHONE_ALLOWED.match(value) or not 7 <= len(digits) <= 15:
        raise ValueError("Enter a phone number (7–15 digits).")
    return value


def _yes_no(spec: AttributeSpec, raw: Any) -> bool:
    if isinstance(raw, bool):
        return raw
    text = str(raw).strip().lower()
    if text in _TRUE:
        return True
    if text in _FALSE:
        return False
    raise ValueError("Choose Yes or No.")


def _choose(spec: AttributeSpec, code: Any, previous: Any = None) -> str:
    code = str(code).strip()
    allowed = spec.active_option_codes if spec.active_option_codes is not None else (spec.option_codes or set())
    previously = previous if isinstance(previous, list) else [previous]
    # A deactivated option a record already holds stays valid when the record is saved again.
    if code in allowed or (code in previously and code in (spec.option_codes or set())):
        return code
    raise ValueError("Choose one of the listed options.")


def validate_value(spec: AttributeSpec, raw: Any, previous: Any = None) -> Any:
    """The normalised value, or None when empty. Raises ValueError with a message for staff."""
    if _is_empty(raw):
        return None
    t = spec.value_type
    if t in ("text", "long_text"):
        return _text(spec, raw)
    if t == "integer":
        return _integer(spec, raw)
    if t == "number":
        return _number(spec, raw)
    if t == "date":
        return _date(spec, raw)
    if t == "email":
        return _email(spec, raw)
    if t == "phone":
        return _phone(spec, raw)
    if t == "yes_no":
        return _yes_no(spec, raw)
    if t == "option":
        return _choose(spec, raw, previous)
    if t == "multi_option":
        items = raw if isinstance(raw, (list, tuple)) else [raw]
        chosen = {_choose(spec, x, previous) for x in items if not _is_empty(x)}
        return sorted(chosen) or None
    raise ValueError("This field has an unknown type.")


def validate_values(
    specs: dict[str, AttributeSpec],
    raw: dict,
    required: set[str],
    previous: dict | None = None,
) -> tuple[dict, dict[str, str]]:
    """Validate a whole form. Returns (clean values without empties, errors by attribute id)."""
    previous = previous or {}
    clean: dict[str, Any] = {}
    errors: dict[str, str] = {}
    for key in raw:
        if str(key) not in specs:
            errors[str(key)] = "This field is not on the form."
    for key, spec in specs.items():
        try:
            value = validate_value(spec, raw.get(key), previous.get(key))
        except ValueError as e:
            errors[key] = str(e)
            continue
        if value is None:
            if key in required:
                errors[key] = "This field is required."
        else:
            clean[key] = value
    return clean, errors


def unique_key(spec: AttributeSpec, value: Any) -> str:
    """How a value is compared for uniqueness: case and surrounding spaces don't matter."""
    if isinstance(value, str):
        return " ".join(value.split()).casefold()
    return str(value)


def display_value(spec: AttributeSpec, value: Any, labels: dict[str, str]) -> str:
    """A value as people read it (option labels instead of codes)."""
    if value is None or value == [] or value == "":
        return ""
    if spec.value_type == "yes_no":
        return "Yes" if value else "No"
    if spec.value_type == "option":
        return labels.get(value, value)
    if spec.value_type == "multi_option":
        return ", ".join(labels.get(v, v) for v in value)
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)
