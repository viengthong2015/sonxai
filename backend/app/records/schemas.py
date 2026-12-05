"""Request bodies for the records setup and data APIs."""
import re
from datetime import date
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from ..schemas import LocalizedLongText, LocalizedText, RequiredText
from .validation import OPTION_TYPES, VALUE_TYPES

CODE_PATTERN = r"^[a-z][a-z0-9_]{0,49}$"
ValueType = Literal["text", "long_text", "integer", "number", "date", "email", "phone", "yes_no", "option", "multi_option"]
assert set(ValueType.__args__) == set(VALUE_TYPES)  # type: ignore[attr-defined]

# Which rule keys each type accepts.
_RULE_KEYS: dict[str, set[str]] = {
    "text": {"max_length"},
    "long_text": {"max_length"},
    "integer": {"min", "max"},
    "number": {"min", "max", "decimals"},
    "date": {"min_date", "max_date", "not_future"},
}
_ISO_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def check_rules(value_type: str, rules: dict[str, Any]) -> dict[str, Any]:
    """Keep only rules that make sense for the type; refuse impossible ones."""
    allowed = _RULE_KEYS.get(value_type, set())
    unknown = set(rules) - allowed
    if unknown:
        raise ValueError(f"Rules not used by this type: {', '.join(sorted(unknown))}.")
    out: dict[str, Any] = {}
    if "max_length" in rules and rules["max_length"] is not None:
        n = rules["max_length"]
        if not isinstance(n, int) or isinstance(n, bool) or not 1 <= n <= 10000:
            raise ValueError("Maximum length must be between 1 and 10000.")
        out["max_length"] = n
    for key in ("min", "max"):
        if key in rules and rules[key] is not None:
            if not isinstance(rules[key], (int, float)) or isinstance(rules[key], bool):
                raise ValueError("Minimum and maximum must be numbers.")
            out[key] = rules[key]
    if "min" in out and "max" in out and out["min"] > out["max"]:
        raise ValueError("The minimum is larger than the maximum.")
    if "decimals" in rules and rules["decimals"] is not None:
        d = rules["decimals"]
        if not isinstance(d, int) or isinstance(d, bool) or not 0 <= d <= 6:
            raise ValueError("Decimals must be between 0 and 6.")
        out["decimals"] = d
    for key in ("min_date", "max_date"):
        if rules.get(key):
            try:
                if not _ISO_DATE.match(str(rules[key])):
                    raise ValueError
                date.fromisoformat(rules[key])
            except ValueError as e:
                raise ValueError("Dates in rules must be YYYY-MM-DD.") from e
            out[key] = rules[key]
    if out.get("min_date") and out.get("max_date") and out["min_date"] > out["max_date"]:
        raise ValueError("The earliest date is after the latest date.")
    if rules.get("not_future"):
        out["not_future"] = True
    return out


class AttributeIn(BaseModel):
    code: str = Field(pattern=CODE_PATTERN)
    name: RequiredText
    description: LocalizedLongText = Field(default_factory=dict)
    value_type: ValueType
    option_set_id: int | None = None
    rules: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def _consistent(self):
        if self.value_type in OPTION_TYPES and self.option_set_id is None:
            raise ValueError("Choose the option set for this dropdown.")
        if self.value_type not in OPTION_TYPES:
            self.option_set_id = None
        self.rules = check_rules(self.value_type, self.rules)
        return self


class ArchiveIn(BaseModel):
    archived: bool


class OptionIn(BaseModel):
    id: int | None = None
    code: str = Field(pattern=r"^[A-Za-z0-9_\-]{1,50}$")
    label: RequiredText
    is_active: bool = True


class OptionSetIn(BaseModel):
    code: str = Field(pattern=CODE_PATTERN)
    name: RequiredText
    options: list[OptionIn] = Field(default_factory=list, max_length=500)

    @field_validator("options")
    @classmethod
    def _unique_codes(cls, options: list[OptionIn]) -> list[OptionIn]:
        codes = [o.code for o in options]
        if len(codes) != len(set(codes)):
            raise ValueError("Each option needs its own code.")
        return options


class PersonTypeIn(BaseModel):
    code: str = Field(pattern=CODE_PATTERN)
    name: RequiredText
    icon: str = Field(default="fa-solid fa-user", max_length=60, pattern=r"^[a-z0-9 \-]+$")


class ProfileItemIn(BaseModel):
    attribute_id: int
    required: bool = False
    unique: bool = False
    show_in_list: bool = False
    searchable: bool = False
    is_title: bool = False


class DatasetFieldIn(BaseModel):
    attribute_id: int
    required: bool = False
    help: LocalizedLongText = Field(default_factory=dict)


class DatasetSectionIn(BaseModel):
    title: LocalizedText = Field(default_factory=dict)
    fields: list[DatasetFieldIn] = Field(default_factory=list, max_length=200)


class DatasetIn(BaseModel):
    code: str = Field(pattern=CODE_PATTERN)
    name: RequiredText
    description: LocalizedLongText = Field(default_factory=dict)
    person_type_id: int
    repeat: Literal["once", "many"] = "once"
    is_active: bool = True
    sections: list[DatasetSectionIn] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def _each_attribute_once(self):
        ids = [f.attribute_id for s in self.sections for f in s.fields]
        if len(ids) != len(set(ids)):
            raise ValueError("Each attribute can appear only once on a form.")
        return self
