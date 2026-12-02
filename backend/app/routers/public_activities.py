"""Public API for school activities: the listing (with filters) and one activity's page.

Only published activities are visible. Newest first; 12 per page (3 or 6 for home-page strips).
"""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import exists, func, select
from sqlalchemy.orm import Session, selectinload

from ..activities import card_out, category_out, detail_out, school_year, school_year_range
from ..database import get_db
from ..models import Activity, ActivityCategory, ActivityItem

router = APIRouter(prefix="/api/public", tags=["public"])

_LOAD = (
    selectinload(Activity.items).selectinload(ActivityItem.image),
    selectinload(Activity.category),
)


@router.get("/activities")
def list_activities(
    category: int | None = None,
    type: Literal["all", "photo", "video"] = "all",
    year: int | None = Query(default=None, ge=2000, le=2100),
    page: int = Query(default=1, ge=1, le=1000),
    limit: int = 12,
    db: Session = Depends(get_db),
):
    if limit not in (3, 6, 12):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "limit must be 3, 6 or 12.")
    conditions = [Activity.is_published.is_(True)]
    if category is not None:
        conditions.append(Activity.category_id == category)
    if type != "all":
        conditions.append(
            exists().where(ActivityItem.activity_id == Activity.id, ActivityItem.kind == type)
        )
    if year is not None:
        first, last = school_year_range(year)
        conditions.append(Activity.activity_date.between(first, last))

    total = db.scalar(select(func.count(Activity.id)).where(*conditions)) or 0
    rows = db.scalars(
        select(Activity)
        .where(*conditions)
        .options(*_LOAD)
        .order_by(Activity.activity_date.desc(), Activity.id.desc())
        .offset((page - 1) * limit)
        .limit(limit)
    ).all()
    dates = db.scalars(select(Activity.activity_date).where(Activity.is_published.is_(True))).all()
    categories = db.scalars(select(ActivityCategory).order_by(ActivityCategory.sort_order, ActivityCategory.id))
    return {
        "items": [card_out(a) for a in rows],
        "page": page,
        "pages": max(1, -(-total // limit)),
        "total": total,
        "years": sorted({school_year(d) for d in dates}, reverse=True),
        "categories": [category_out(c) for c in categories],
    }


@router.get("/activities/{slug}")
def get_activity(slug: str, db: Session = Depends(get_db)):
    a = db.scalar(select(Activity).where(Activity.slug == slug, Activity.is_published.is_(True)).options(*_LOAD))
    if a is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Activity not found.")
    return detail_out(db, a)
