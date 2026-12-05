"""The single permission check for records (design §6) — ready for role-based access.

Every records endpoint goes through `require(...)` or `ensure(...)`, which call `authorize`.
Today every active administrator may do everything (the system's current behaviour). When roles
are added (tables roles, role_permissions, user_roles), only `authorize` and `user_permissions`
change; endpoints, screens and data stay as they are.
"""
from fastapi import Depends, HTTPException, Request, status

from ..deps import get_current_user
from ..models import User

PERMISSIONS = ("records.setup", "records.view", "records.create", "records.edit", "records.delete")
FORBIDDEN = "You do not have permission to do this."


def authorize(user: User, action: str, *, person_type_id: int | None = None, dataset_id: int | None = None) -> bool:
    """May `user` do `action` (one of PERMISSIONS), optionally for one person type or form?"""
    if action not in PERMISSIONS:
        return False
    return bool(user and user.is_active)  # no roles yet: every active administrator


def user_permissions(user: User) -> list[str]:
    """What the admin screens may show to this user. "*" = everything (no roles yet)."""
    return ["*"] if user and user.is_active else []


def ensure(user: User, action: str, **scope: int | None) -> None:
    """Raise 403 unless authorized. For endpoints that learn the scope after loading a record."""
    if not authorize(user, action, **scope):
        raise HTTPException(status.HTTP_403_FORBIDDEN, FORBIDDEN)


def require(action: str):
    """FastAPI dependency: the signed-in user, if allowed to do `action`.

    A `person_type_id` or `dataset_id` in the path narrows the check to that person type or form.
    """

    def dependency(request: Request, user: User = Depends(get_current_user)) -> User:
        params = request.path_params
        scope = {
            "person_type_id": int(params["person_type_id"]) if "person_type_id" in params else None,
            "dataset_id": int(params["dataset_id"]) if "dataset_id" in params else None,
        }
        ensure(user, action, **scope)
        return user

    return dependency
