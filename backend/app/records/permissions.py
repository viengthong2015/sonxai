"""The single permission check for records (design §6), backed by Users & Roles (app/access.py).

Every records endpoint goes through `require(...)` or `ensure(...)`, which call `authorize`. A role
grants an action for all records ("records.edit"); the scoped forms "records.edit:type:3" and
"records.view:dataset:7" are understood here too, for roles limited to one person type or form.
"""
from fastapi import Depends, HTTPException, Request, status

from ..access import FORBIDDEN, has_permission, permission_list, permissions_of
from ..deps import get_current_user
from ..models import User

PERMISSIONS = ("records.setup", "records.view", "records.create", "records.edit", "records.delete")


def authorize(user: User, action: str, *, person_type_id: int | None = None, dataset_id: int | None = None) -> bool:
    """May `user` do `action` (one of PERMISSIONS), optionally for one person type or form?"""
    if action not in PERMISSIONS:
        return False
    if has_permission(user, action):
        return True
    granted = permissions_of(user)
    if person_type_id is not None and f"{action}:type:{person_type_id}" in granted:
        return True
    return dataset_id is not None and f"{action}:dataset:{dataset_id}" in granted


def user_permissions(user: User) -> list[str]:
    """What the admin screens may show to this user ("*" = everything)."""
    return permission_list(user)


def ensure(user: User, action: str, **scope: int | None) -> None:
    """Raise 403 unless authorized. For endpoints that learn the scope after loading a record."""
    if not authorize(user, action, **scope):
        raise HTTPException(status.HTTP_403_FORBIDDEN, FORBIDDEN)


def require(*actions: str):
    """FastAPI dependency: the signed-in user, if allowed to do any of `actions`.

    A `person_type_id` or `dataset_id` in the path narrows the check to that person type or form.
    """

    def dependency(request: Request, user: User = Depends(get_current_user)) -> User:
        params = request.path_params
        scope = {
            "person_type_id": int(params["person_type_id"]) if "person_type_id" in params else None,
            "dataset_id": int(params["dataset_id"]) if "dataset_id" in params else None,
        }
        if not any(authorize(user, action, **scope) for action in actions):
            raise HTTPException(status.HTTP_403_FORBIDDEN, FORBIDDEN)
        return user

    return dependency
