"""Users & Roles: who may do what in the admin panel.

Every user has one role; a role is a list of permission codes such as "pages.edit". The catalog
below lists every code, grouped by the admin menu it belongs to, in sidebar order. "<area>.view"
also shows that menu. The server checks every admin action through `require` / `has_permission`;
the screens only hide what the server would refuse anyway.

The system role (Administrator) may do everything ("*"), and cannot be changed or deleted. Nobody
can hand out more than they have: roles and users can only be given permissions the acting user
holds (`covers`), so only administrators can make administrators.
"""
from dataclasses import dataclass
from typing import Any

from fastapi import Depends, HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .deps import get_current_user
from .models import Role, User
from .schemas import LANG_CODE_RE, SOURCE_LANG

FULL_ACCESS = "*"
ADMIN_ROLE_NAME = "Administrator"
FORBIDDEN = "You do not have permission to do this."


@dataclass(frozen=True)
class Area:
    """One admin menu and the actions a role can be allowed there: (action, permission code)."""

    key: str
    label: str
    actions: tuple[tuple[str, str], ...]

    @property
    def view(self) -> str | None:
        return next((code for action, code in self.actions if action == "view"), None)


def _area(key: str, label: str, *actions: str) -> Area:
    return Area(key, label, tuple((a, f"{key}.{a}") for a in actions))


CRUD = ("view", "create", "edit", "delete")

AREAS: tuple[Area, ...] = (
    _area("dashboard", "Dashboard", "view"),
    _area("stats", "Visitor statistics", "view"),
    _area("pages", "Menus & Pages", *CRUD),
    _area("activities", "Activities", *CRUD),
    _area("applications", "Applications", "view", "edit", "delete"),
    _area("records", "Records", *CRUD),
    _area("settings", "Site settings", "view", "edit"),
    _area("translations", "Translations", "view", "edit"),
    _area("languages", "Languages", "view", "edit"),
    _area("publish", "Publish & history", "view", "publish"),
    # Data setup kept the permission code it had before roles existed.
    Area("data_setup", "Data setup", (("manage", "records.setup"),)),
    _area("users", "Users & Roles", *CRUD),
)

ALL_PERMISSIONS: tuple[str, ...] = tuple(code for area in AREAS for _, code in area.actions)
_ORDER = {code: i for i, code in enumerate(ALL_PERMISSIONS)}
_AREA_OF = {code: area for area in AREAS for _, code in area.actions}

# Any of these lets a user upload or pick images and ask for machine translations.
CONTENT_EDITING = ("pages.create", "pages.edit", "activities.create", "activities.edit", "settings.edit")
# Any of these lets a user open the draft preview of the website.
CONTENT_VIEWING = ("pages.view", "activities.view", "settings.view", "translations.view", "publish.view")


# ---------------------------------------------------------------- checks
def role_permissions(role: Role | None) -> frozenset[str]:
    """The codes a role grants ({"*"} for the Administrator role). Unknown codes are ignored."""
    if role is None:
        return frozenset()
    if role.is_system:
        return frozenset({FULL_ACCESS})
    return frozenset(code for code in role.permissions or () if code in _ORDER)


def permissions_of(user: User | None) -> frozenset[str]:
    """What `user` may do right now: nothing when signed out, deactivated or without a role."""
    if user is None or not user.is_active:
        return frozenset()
    return role_permissions(user.role)


def has_permission(user: User | None, code: str) -> bool:
    granted = permissions_of(user)
    return FULL_ACCESS in granted or code in granted


def has_any(user: User | None, *codes: str) -> bool:
    return any(has_permission(user, code) for code in codes)


def ensure_any(user: User | None, *codes: str) -> None:
    if not has_any(user, *codes):
        raise HTTPException(status.HTTP_403_FORBIDDEN, FORBIDDEN)


def require(*codes: str):
    """FastAPI dependency: the signed-in user, if their role grants any of `codes`."""

    def dependency(user: User = Depends(get_current_user)) -> User:
        ensure_any(user, *codes)
        return user

    return dependency


def permission_list(user: User | None) -> list[str]:
    """For GET /auth/me: what the screens may show this user, in catalog order ("*" = everything)."""
    granted = permissions_of(user)
    if FULL_ACCESS in granted:
        return [FULL_ACCESS]
    return sorted(granted, key=_ORDER.__getitem__)


def covers(actor: User, granted: frozenset[str]) -> bool:
    """May `actor` hand out (or take charge of someone with) these permissions?"""
    mine = permissions_of(actor)
    if FULL_ACCESS in mine:
        return True
    return FULL_ACCESS not in granted and granted <= mine


# ---------------------------------------------------------------- saving roles
class UnknownPermission(ValueError):
    pass


def clean_permissions(codes: list[str]) -> list[str]:
    """Validate a role's codes, add the "view" each action needs, and sort them in catalog order."""
    unknown = [c for c in codes if c not in _ORDER]
    if unknown:
        raise UnknownPermission(f"Unknown permission: {unknown[0]}.")
    out = set(codes)
    for code in codes:
        view = _AREA_OF[code].view
        if view:
            out.add(view)  # creating, changing or deleting needs the menu itself
    return sorted(out, key=_ORDER.__getitem__)


def catalog() -> list[dict[str, Any]]:
    """For the role editor: every area with its actions, in sidebar order."""
    return [
        {"key": a.key, "label": a.label, "actions": [{"action": act, "code": code} for act, code in a.actions]}
        for a in AREAS
    ]


# ---------------------------------------------------------------- startup
def ensure_roles(db: Session) -> Role:
    """Create the Administrator role once. Accounts from before roles existed are given it then,
    so upgrading keeps everyone's access; afterwards a user without a role may do nothing."""
    admin = db.scalar(select(Role).where(Role.is_system.is_(True)))
    if admin is None:
        admin = Role(
            name=ADMIN_ROLE_NAME,
            description="Full access to everything, including users and roles.",
            is_system=True,
            permissions=[],
        )
        db.add(admin)
        db.flush()
        db.execute(update(User).where(User.role_id.is_(None)).values(role_id=admin.id))
    db.commit()
    return admin


# ---------------------------------------------------------------- translators
def _is_localized(value: Any, codes: set[str]) -> bool:
    """A text in several languages: {"en": "...", "lo": "..."} (or empty)."""
    if not isinstance(value, dict):
        return False
    if not value:
        return True
    return (
        SOURCE_LANG in value
        and all(isinstance(k, str) and k in codes for k in value)
        and all(v is None or isinstance(v, str) for v in value.values())
    )


def only_translations_differ(old: Any, new: Any, codes: set[str]) -> bool:
    """True when `new` equals `old` except for the non-English values of multilingual texts.

    Lets someone allowed to translate (but not to edit) save a page, menu, category or setting
    through the same endpoint the editors use, without being able to change anything else.
    """
    if _is_localized(old, codes) and _is_localized(new, codes):
        return (old.get(SOURCE_LANG) or "") == (new.get(SOURCE_LANG) or "")
    if isinstance(old, dict) and isinstance(new, dict):
        return old.keys() == new.keys() and all(only_translations_differ(old[k], new[k], codes) for k in old)
    if isinstance(old, (list, tuple)) and isinstance(new, (list, tuple)):
        return len(old) == len(new) and all(only_translations_differ(o, n, codes) for o, n in zip(old, new))
    return old == new


def language_codes(settings: dict[str, Any]) -> set[str]:
    codes = {str(lang.get("code")) for lang in settings.get("languages") or [] if isinstance(lang, dict)}
    return {c for c in codes if LANG_CODE_RE.match(c)} | {SOURCE_LANG}


def ensure_edit_or_translation(user: User, edit_code: str, old: Any, new: Any, codes: set[str]) -> None:
    """Allow the change with `edit_code`, or with translations.edit when only translations changed."""
    if has_permission(user, edit_code):
        return
    if has_permission(user, "translations.edit") and only_translations_differ(old, new, codes):
        return
    raise HTTPException(status.HTTP_403_FORBIDDEN, FORBIDDEN)
