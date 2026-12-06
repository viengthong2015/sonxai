from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from . import models  # noqa: F401  (register tables)
from .records import models as records_models  # noqa: F401  (register tables)
from .config import settings
from .database import Base, SessionLocal, engine
from .access import ensure_roles
from .media_store import copy_disk_files_to_database, media_content
from .schema_upgrade import upgrade_schema
from .activities import seed_categories
from .records.structure import seed_person_types
from .routers import admin_activities, admin_content, admin_i18n, admin_misc, admin_users, auth, public, public_activities, records_data, records_setup, stats

UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}

CONTENT_SECURITY_POLICY = (
    "default-src 'self'; "
    "img-src 'self' data: https:; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
    "font-src 'self' data: https://fonts.gstatic.com; "
    "script-src 'self'; "
    "connect-src 'self'; "
    # Activity videos play in YouTube's privacy-enhanced player or Facebook's video plugin.
    "frame-src 'self' https://www.youtube-nocookie.com https://www.facebook.com; "
    # 'self': the admin's User manual shows the site's own preview in a frame; other sites still can't.
    "frame-ancestors 'self'; base-uri 'self'; form-action 'self'"
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(engine)
    upgrade_schema(engine)
    with SessionLocal() as db:
        ensure_roles(db)
        copy_disk_files_to_database(db)
        seed_categories(db)
        seed_person_types(db)
    yield


app = FastAPI(
    title=settings.app_name,
    lifespan=lifespan,
    docs_url="/api/docs" if settings.is_dev else None,
    redoc_url=None,
    openapi_url="/api/openapi.json" if settings.is_dev else None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Content-Type", "X-Requested-With"],
)


@app.middleware("http")
async def security_middleware(request: Request, call_next):
    # CSRF defence: state-changing API calls must carry a custom header. Browsers will not
    # send it cross-site without a CORS preflight, which our CORS policy rejects.
    if request.method in UNSAFE_METHODS and request.url.path.startswith("/api/"):
        if request.headers.get("x-requested-with") != "XMLHttpRequest":
            return JSONResponse({"detail": "Missing CSRF header."}, status_code=403)

    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    # SAMEORIGIN (not DENY): the Page map in the User manual frames the site's own preview.
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    if request.url.path.startswith("/api/admin") or request.url.path.startswith("/api/auth"):
        response.headers["Cache-Control"] = "no-store"
    if response.headers.get("content-type", "").startswith("text/html") and not request.url.path.startswith("/api/docs"):
        response.headers.setdefault("Content-Security-Policy", CONTENT_SECURITY_POLICY)
    return response


app.include_router(auth.router)
app.include_router(public.router)
app.include_router(admin_content.router)
app.include_router(admin_misc.router)
app.include_router(admin_users.router)
app.include_router(admin_i18n.public_router)
app.include_router(admin_i18n.router)
app.include_router(stats.public_router)
app.include_router(stats.router)
app.include_router(admin_activities.router)
app.include_router(public_activities.router)
app.include_router(records_setup.router)
app.include_router(records_data.router)

@app.get("/uploads/{filename}", include_in_schema=False)
def uploaded_image(filename: str):
    """A Media library image, from the database (file names are unique, so it never changes)."""
    with SessionLocal() as db:
        media = media_content(db, filename)
        if media is None:
            raise HTTPException(404, "Not found.")
        return Response(
            content=media.data,
            media_type=media.content_type,
            headers={"Cache-Control": "public, max-age=31536000, immutable"},
        )


@app.get("/api/health", tags=["meta"])
def health():
    return {"status": "ok"}


# Serve the built React app (frontend/dist) when present, so production can run as a
# single process. During development Vite serves the frontend and proxies /api here.
_dist = settings.frontend_dist.resolve()
if (_dist / "index.html").is_file():
    if (_dist / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=_dist / "assets"), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str):
        if full_path.startswith(("api/", "uploads/")):
            raise HTTPException(404, "Not found.")
        candidate = (_dist / full_path).resolve()
        if full_path and candidate.is_file() and _dist in candidate.parents:
            return FileResponse(candidate)
        return FileResponse(_dist / "index.html")
