"""Visitor statistics: the public site reports page views; administrators read the totals."""
from fastapi import APIRouter, Depends, Query, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..database import get_db
from ..access import require
from ..deps import get_current_user
from ..security import RateLimiter, client_ip
from ..visits import normalize_path, record_visit, visitor_stats

public_router = APIRouter(prefix="/api/public", tags=["public"])
router = APIRouter(prefix="/api/admin", tags=["admin: statistics"], dependencies=[Depends(get_current_user)])

# A person clicking around generates a few views a minute; this only stops floods.
visit_limiter = RateLimiter(max_events=60, window_seconds=60)


class VisitIn(BaseModel):
    path: str = Field(default="/", max_length=300)


@public_router.post("/visit", status_code=status.HTTP_204_NO_CONTENT)
def track_visit(payload: VisitIn, request: Request, db: Session = Depends(get_db)):
    """Called by the public website once per page view. Always answers 204, counted or not."""
    if request.headers.get("dnt") == "1" or request.headers.get("sec-gpc") == "1":
        return Response(status_code=status.HTTP_204_NO_CONTENT)  # visitor asked not to be tracked
    ip = client_ip(request)
    key = f"visit:{ip}"
    if visit_limiter.is_limited(key):
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    visit_limiter.hit(key)
    path = normalize_path(payload.path)
    if path:
        record_visit(db, path, ip, request.headers.get("user-agent", ""))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/stats", dependencies=[Depends(require("stats.view"))])
def get_stats(period: str = Query("7d", pattern="^(today|7d|30d)$"), db: Session = Depends(get_db)):
    return visitor_stats(db, period)
