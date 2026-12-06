"""Test setup: runs the app against a separate PostgreSQL database.

The database comes from TEST_DATABASE_URL, or else from DATABASE_URL in backend/.env with the
database name replaced by `sonxai_test`. Every table is emptied before each test, so the test
database name must end in `_test`; anything else is refused to protect real data.
"""
import os
from io import BytesIO
from pathlib import Path

import pytest


def _test_database_url() -> str:
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        env = Path(__file__).resolve().parent.parent / ".env"
        for line in env.read_text(encoding="utf-8").splitlines() if env.exists() else []:
            if line.strip().startswith("DATABASE_URL="):
                url = line.split("=", 1)[1].strip().rsplit("/", 1)[0] + "/sonxai_test"
    if not url or not url.rsplit("/", 1)[-1].split("?")[0].endswith("_test"):
        raise RuntimeError("Set TEST_DATABASE_URL to a database whose name ends in _test.")
    return url


# Must happen before the app (and its settings) are imported.
os.environ["DATABASE_URL"] = _test_database_url()
os.environ["SECRET_KEY"] = "test-secret-key-" + "x" * 32
os.environ["ENVIRONMENT"] = "test"

from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.database import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.access import ensure_roles  # noqa: E402
from app.models import Role, User  # noqa: E402
from app.security import create_access_token, hash_password  # noqa: E402
from app.config import settings  # noqa: E402
from app.schema_upgrade import upgrade_schema  # noqa: E402

Base.metadata.create_all(engine)
upgrade_schema(engine)  # a test database made by an older version lacks newer columns


@pytest.fixture(autouse=True)
def _empty_tables():
    names = ", ".join(f'"{t.name}"' for t in Base.metadata.sorted_tables)
    with engine.begin() as conn:
        conn.execute(text(f"TRUNCATE {names} RESTART IDENTITY CASCADE"))
    yield


@pytest.fixture
def db():
    with SessionLocal() as session:
        yield session


@pytest.fixture
def client():
    with TestClient(app, headers={"X-Requested-With": "XMLHttpRequest"}) as c:
        yield c


@pytest.fixture
def admin_client(db):
    """Signed in as a user with the Administrator role (may do everything)."""
    user = User(username="tester", full_name="Tester", password_hash=hash_password("password123"), role_id=ensure_roles(db).id)
    db.add(user)
    db.commit()
    db.refresh(user)
    with TestClient(app, headers={"X-Requested-With": "XMLHttpRequest"}) as c:
        c.cookies.set(settings.cookie_name, create_access_token(user))
        yield c


@pytest.fixture
def client_as(db):
    """client_as("pages.view", "pages.edit"): a client signed in as a new user whose role grants
    exactly these permission codes (no codes: a role that grants nothing)."""
    clients = []

    def make(*codes: str, username: str | None = None) -> TestClient:
        n = len(clients) + 1
        role = Role(name=f"Role {n}", permissions=list(codes))
        db.add(role)
        db.flush()
        user = User(username=username or f"user{n}", full_name=f"User {n}", password_hash=hash_password("password123"), role_id=role.id)
        db.add(user)
        db.commit()
        db.refresh(user)
        c = TestClient(app, headers={"X-Requested-With": "XMLHttpRequest"})
        c.__enter__()
        c.cookies.set(settings.cookie_name, create_access_token(user))
        clients.append(c)
        return c

    yield make
    for c in clients:
        c.__exit__(None, None, None)


def make_jpeg(w: int, h: int, orientation: int | None = None, gps: bool = False) -> bytes:
    """A JPEG of w×h pixels whose left half is red, optionally with EXIF orientation and GPS."""
    img = Image.new("RGB", (w, h), (30, 60, 160))
    img.paste((220, 40, 40), (0, 0, w // 2, h))
    exif = Image.Exif()
    if orientation:
        exif[0x0112] = orientation
    if gps:
        exif[0x8825] = {1: "N", 2: (17.0, 58.0, 0.0), 3: "E", 4: (102.0, 36.0, 0.0)}
    out = BytesIO()
    img.save(out, "JPEG", exif=exif.tobytes() if (orientation or gps) else b"")
    return out.getvalue()


@pytest.fixture(name="make_jpeg")
def _make_jpeg_fixture():
    return make_jpeg
