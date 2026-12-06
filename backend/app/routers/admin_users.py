"""Users & Roles: accounts that can sign in to the admin panel, and the roles that say what they
may do (see access.py for the permission catalog and the rules)."""
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..access import FORBIDDEN, UnknownPermission, catalog, clean_permissions, covers, require, role_permissions
from ..database import get_db
from ..models import Role, User
from ..schemas import RoleIn, RoleOut, UserCreate, UserOut, UserUpdate
from ..security import hash_password

router = APIRouter(prefix="/api/admin", tags=["admin: users & roles"])

TOO_MUCH = "You cannot give someone more permissions than you have yourself."
SYSTEM_ROLE = "The Administrator role always has full access. It cannot be changed or deleted."


def _forbid_unless(ok: bool, message: str = FORBIDDEN) -> None:
    if not ok:
        raise HTTPException(status.HTTP_403_FORBIDDEN, message)


# ---------------------------------------------------------------- users
def _get_user(db: Session, user_id: int) -> User:
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found.")
    return user


def _get_role_for_user(db: Session, role_id: int) -> Role:
    role = db.get(Role, role_id)
    if role is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That role does not exist.")
    return role


@router.get("/users", response_model=list[UserOut], dependencies=[Depends(require("users.view"))])
def list_users(db: Session = Depends(get_db)):
    return db.scalars(select(User).order_by(User.id)).all()


@router.post("/users", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def create_user(payload: UserCreate, current: User = Depends(require("users.create")), db: Session = Depends(get_db)):
    role = _get_role_for_user(db, payload.role_id)
    _forbid_unless(covers(current, role_permissions(role)), TOO_MUCH)
    exists = db.scalar(select(User.id).where(func.lower(User.username) == payload.username.lower()))
    if exists:
        raise HTTPException(status.HTTP_409_CONFLICT, "That username is already taken.")
    user = User(
        username=payload.username,
        full_name=payload.full_name.strip(),
        password_hash=hash_password(payload.password),
        role_id=role.id,
        language=payload.language,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@router.put("/users/{user_id}", response_model=UserOut)
def update_user(user_id: int, payload: UserUpdate, current: User = Depends(require("users.edit")), db: Session = Depends(get_db)):
    user = _get_user(db, user_id)
    # Nobody takes charge of someone who may do more than they may.
    _forbid_unless(covers(current, role_permissions(user.role)))
    sent = payload.model_fields_set
    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
    if "language" in sent:
        user.language = payload.language
    if payload.role_id is not None and payload.role_id != user.role_id:
        if user.id == current.id:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "You cannot change your own role.")
        role = _get_role_for_user(db, payload.role_id)
        _forbid_unless(covers(current, role_permissions(role)), TOO_MUCH)
        user.role_id = role.id
    if payload.is_active is not None:
        if user.id == current.id and not payload.is_active:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "You cannot deactivate your own account.")
        if user.is_active and not payload.is_active:
            user.token_version += 1
        user.is_active = payload.is_active
    if payload.password:
        if user.id == current.id:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Use 'Change password' to change your own password.")
        user.password_hash = hash_password(payload.password)
        user.token_version += 1
    db.commit()
    db.refresh(user)
    return user


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_user(user_id: int, current: User = Depends(require("users.delete")), db: Session = Depends(get_db)):
    user = _get_user(db, user_id)
    if user.id == current.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "You cannot delete your own account.")
    _forbid_unless(covers(current, role_permissions(user.role)))
    db.delete(user)
    db.commit()


# ---------------------------------------------------------------- roles
@router.get("/permissions", dependencies=[Depends(require("users.view"))])
def list_permissions():
    """Every admin menu with the actions a role can be allowed there, in sidebar order."""
    return catalog()


def _role_out(role: Role, user_count: int) -> RoleOut:
    out = RoleOut.model_validate(role)
    out.permissions = sorted(role_permissions(role)) if role.is_system else list(role.permissions)
    out.user_count = user_count
    return out


def _user_counts(db: Session) -> dict[int, int]:
    rows = db.execute(select(User.role_id, func.count(User.id)).where(User.role_id.is_not(None)).group_by(User.role_id))
    return {role_id: n for role_id, n in rows}


def _get_role(db: Session, role_id: int) -> Role:
    role = db.get(Role, role_id)
    if role is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Role not found.")
    return role


def _check_name(db: Session, name: str, exclude_id: int | None = None) -> None:
    if not name:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "The name is required.")
    stmt = select(Role.id).where(func.lower(Role.name) == name.lower())
    if exclude_id is not None:
        stmt = stmt.where(Role.id != exclude_id)
    if db.scalar(stmt):
        raise HTTPException(status.HTTP_409_CONFLICT, "A role with this name already exists.")


def _clean(codes: list[str]) -> list[str]:
    try:
        return clean_permissions(codes)
    except UnknownPermission as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(e)) from e


@router.get("/roles", response_model=list[RoleOut], dependencies=[Depends(require("users.view"))])
def list_roles(db: Session = Depends(get_db)):
    counts = _user_counts(db)
    roles = db.scalars(select(Role).order_by(Role.is_system.desc(), func.lower(Role.name))).all()
    return [_role_out(r, counts.get(r.id, 0)) for r in roles]


@router.post("/roles", response_model=RoleOut, status_code=status.HTTP_201_CREATED)
def create_role(payload: RoleIn, current: User = Depends(require("users.create")), db: Session = Depends(get_db)):
    codes = _clean(payload.permissions)
    _forbid_unless(covers(current, frozenset(codes)), TOO_MUCH)
    _check_name(db, payload.name)
    role = Role(name=payload.name, description=payload.description, permissions=codes)
    db.add(role)
    db.commit()
    db.refresh(role)
    return _role_out(role, 0)


@router.put("/roles/{role_id}", response_model=RoleOut)
def update_role(role_id: int, payload: RoleIn, current: User = Depends(require("users.edit")), db: Session = Depends(get_db)):
    role = _get_role(db, role_id)
    if role.is_system:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, SYSTEM_ROLE)
    codes = _clean(payload.permissions)
    _forbid_unless(covers(current, role_permissions(role)) and covers(current, frozenset(codes)), TOO_MUCH)
    _check_name(db, payload.name, exclude_id=role.id)
    role.name = payload.name
    role.description = payload.description
    role.permissions = codes
    db.commit()
    db.refresh(role)
    return _role_out(role, _user_counts(db).get(role.id, 0))


@router.delete("/roles/{role_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_role(role_id: int, current: User = Depends(require("users.delete")), db: Session = Depends(get_db)):
    role = _get_role(db, role_id)
    if role.is_system:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, SYSTEM_ROLE)
    _forbid_unless(covers(current, role_permissions(role)), TOO_MUCH)
    n = _user_counts(db).get(role.id, 0)
    if n:
        who = "1 user still has" if n == 1 else f"{n} users still have"
        raise HTTPException(status.HTTP_409_CONFLICT, f"{who} this role. Give them another role first.")
    db.delete(role)
    db.commit()
