"""Privacy-friendly visitor statistics for the public website.

Each page view is stored with the school's local day and hour, the page path, and an
anonymous visitor code: an HMAC of (day, IP address, browser) keyed with the server's secret.
The code changes every day and cannot be turned back into an IP address, so a person is
counted once per day without any personal data being stored. Bots are skipped, "Do Not Track"
is respected, and rows older than `stats_keep_days` are deleted.

"Visitors" for a period is the sum of the daily unique visitors (someone who comes back on
three days counts three times), the usual "visits" figure of privacy-friendly analytics.
"""
import hashlib
import hmac
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from .config import settings
from .models import PageVisit

PERIODS = {"today": 1, "7d": 7, "30d": 30}

_BOT_RE = re.compile(
    r"bot|crawl|spider|slurp|preview|headless|lighthouse|pagespeed|monitor|uptime|curl|wget|python|"
    r"httpclient|okhttp|scrapy|facebookexternalhit|whatsapp|telegram|discord|skype",
    re.IGNORECASE,
)
_PATH_RE = re.compile(r"^/[A-Za-z0-9\-_/]*$")
_last_purge: date | None = None


def local_now() -> datetime:
    """Now in the school's time zone (a fixed offset: Laos has no daylight saving time)."""
    return datetime.now(timezone.utc) + timedelta(hours=settings.stats_utc_offset_hours)


def normalize_path(raw: str) -> str | None:
    """A clean page path such as "/" or "/about", or None for anything that is not a page."""
    path = (raw or "").split("?", 1)[0].split("#", 1)[0].strip()[:200]
    if len(path) > 1:
        path = path.rstrip("/")
    if not path.startswith("/") or not _PATH_RE.match(path):
        return None
    if path == "/admin" or path.startswith("/admin/") or path.startswith("/api/"):
        return None
    return path.lower()


def _visitor_code(day: date, ip: str, user_agent: str) -> str:
    message = f"{day.isoformat()}|{ip}|{user_agent}".encode()
    return hmac.new(settings.secret_key.encode(), message, hashlib.sha256).hexdigest()[:32]


def record_visit(db: Session, path: str, ip: str, user_agent: str) -> bool:
    """Store one page view. Returns False when it is skipped (bots, missing browser)."""
    global _last_purge
    if not user_agent or _BOT_RE.search(user_agent):
        return False
    now = local_now()
    day = now.date()
    db.add(PageVisit(day=day, hour=now.hour, visitor=_visitor_code(day, ip, user_agent[:400]), path=path))
    if _last_purge != day:  # at most once a day per process
        db.execute(delete(PageVisit).where(PageVisit.day < day - timedelta(days=settings.stats_keep_days)))
        _last_purge = day
    db.commit()
    return True


def _totals(db: Session, first: date, last: date, max_hour: int | None = None) -> dict[str, int]:
    conditions = [PageVisit.day >= first, PageVisit.day <= last]
    if max_hour is not None:
        conditions.append(PageVisit.hour <= max_hour)
    row = db.execute(
        select(func.count(func.distinct(PageVisit.visitor)), func.count(PageVisit.id)).where(*conditions)
    ).one()
    return {"visitors": int(row[0] or 0), "pageviews": int(row[1] or 0)}


def visitor_stats(db: Session, period: str) -> dict[str, Any]:
    days = PERIODS[period]
    now = local_now()
    today = now.date()
    first = today - timedelta(days=days - 1)

    if period == "today":
        # Compare with yesterday up to the same hour, so a half-finished day is compared fairly.
        yesterday = today - timedelta(days=1)
        previous = _totals(db, yesterday, yesterday, max_hour=now.hour)
        rows = db.execute(
            select(PageVisit.hour, func.count(func.distinct(PageVisit.visitor)), func.count(PageVisit.id))
            .where(PageVisit.day == today)
            .group_by(PageVisit.hour)
        ).all()
        by_hour = {int(h): (int(v), int(p)) for h, v, p in rows}
        series = [
            {"key": f"{h:02d}:00", "visitors": by_hour.get(h, (0, 0))[0], "pageviews": by_hour.get(h, (0, 0))[1]}
            for h in range(now.hour + 1)
        ]
        granularity = "hour"
    else:
        previous = _totals(db, first - timedelta(days=days), first - timedelta(days=1))
        rows = db.execute(
            select(PageVisit.day, func.count(func.distinct(PageVisit.visitor)), func.count(PageVisit.id))
            .where(PageVisit.day >= first, PageVisit.day <= today)
            .group_by(PageVisit.day)
        ).all()
        by_day = {d: (int(v), int(p)) for d, v, p in rows}
        series = []
        for i in range(days):
            d = first + timedelta(days=i)
            v, p = by_day.get(d, (0, 0))
            series.append({"key": d.isoformat(), "visitors": v, "pageviews": p})
        granularity = "day"

    top = db.execute(
        select(PageVisit.path, func.count(func.distinct(PageVisit.visitor)), func.count(PageVisit.id))
        .where(PageVisit.day >= first, PageVisit.day <= today)
        .group_by(PageVisit.path)
        .order_by(func.count(func.distinct(PageVisit.visitor)).desc(), PageVisit.path)
        .limit(8)
    ).all()

    return {
        "period": period,
        "granularity": granularity,
        "utc_offset_hours": settings.stats_utc_offset_hours,
        "today": today.isoformat(),
        "today_totals": _totals(db, today, today),
        "totals": _totals(db, first, today),
        "previous": previous,
        "series": series,
        "top_pages": [{"path": p, "visitors": int(v), "pageviews": int(c)} for p, v, c in top],
    }
