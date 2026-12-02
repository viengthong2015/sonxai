# School Activities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff publish school activities (title, date, category, story, many photos, video links, per-photo captions, one of four layouts); visitors browse them on a Gallery page and open each activity's page with a full-screen viewer.

**Architecture:** New tables (`stored_images`, `activity_categories`, `activities`, `activity_items`) with photos resized by Pillow and stored in PostgreSQL. A service module holds the rules (slugs, video links, school years, publishing); an admin router and a public router expose them. The React app gets an Activities admin screen, an `activities` page block (listing), an activity page with four layouts and a viewer, and hooks into Translations, Visitor statistics and the User manual.

**Tech Stack:** FastAPI, SQLAlchemy 2, PostgreSQL (JSONB), Pillow, pytest + Starlette TestClient; React 18, TanStack Query, Tailwind.

**Spec:** `docs/superpowers/specs/2026-12-01-activities-design.md`

## Global Constraints
- Photos: accept JPEG, PNG, WebP; max **15 MB** per file; store WebP *large* ≤ **1600 px** and *thumb* ≤ **480 px** (longest side); rotate by EXIF orientation, then drop **all** metadata.
- HEIC upload → 415 with message: `Save the photo as JPEG and try again.`
- Videos: YouTube (`youtube.com/watch?v=`, `youtu.be/`, `youtube.com/shorts/`) embedded via `https://www.youtube-nocookie.com/embed/<id>`; Facebook video links embedded via `https://www.facebook.com/plugins/video.php?href=<urlencoded>`; nothing else accepted.
- Layout values exactly: `gallery` (default), `story`, `highlight`, `slideshow`; UI names **Gallery**, **Photo story**, **Highlight**, **Slideshow**.
- Publishing: per activity; an activity cannot be published unless `consent_confirmed` — error text `Tick “Parents agreed to these photos being published” before publishing.`; edits to a published activity are live immediately.
- School year runs **1 September – 31 August**, labelled `2026–2027`.
- Listing page size **12**; block option *Show*: `latest3`, `latest6`, `all`.
- Seed categories once (when the table is empty), English names in this order: Classroom learning, Arts & culture, Sports, Ceremonies & events, Field trips, Teachers.
- Localized text is `{lang: text}` JSON, English source; rich text field is named `story_html` in the API so existing sanitizing/auto-translate treat it as HTML.
- All admin wording through `at()`/`msg()`; every new sidebar screen gets a User manual section (`npm run build` runs `check-manual.mjs`).
- Do not commit or push; the owner commits. Each task ends with its checks passing.

## Review Focus
1. **A portrait phone photo (EXIF orientation 6)** must appear upright on the site → test in Task 1.
2. **A large camera photo (4000×3000, several MB)** must upload and come back ≤ 1600 px → test in Task 1.
3. **Two activities with the same title** ("Sports day") must get different addresses → test in Task 2.
4. **A pasted link that is not YouTube/Facebook** (`javascript:alert(1)`, `https://example.com/v.mp4`) must be refused with a clear message → test in Task 3.
5. **Deleting a category still used by activities** must keep the activities (category becomes empty) → test in Task 2.

---

### Task 1: Test harness and photo storage

**Files:**
- Create: `backend/requirements-dev.txt`, `backend/tests/conftest.py`, `backend/tests/test_images.py`, `backend/app/images.py`
- Modify: `backend/requirements.txt` (add `Pillow>=11,<12`), `backend/app/models.py` (add `StoredImage`), `backend/app/config.py` (`max_photo_mb: int = 15`), `backend/app/routers/public.py` (image route)

**Interfaces:**
- Produces: `images.ImageError(ValueError)`; `images.process_image(data: bytes) -> ProcessedImage` (dataclass: `width:int, height:int, large:bytes, thumb:bytes`, both WebP); `images.store_image(db: Session, data: bytes, user_id: int | None) -> StoredImage` (commits nothing; caller commits); model `StoredImage(id, content_type, width, height, large, thumb, size, uploaded_by_id, created_at)`; route `GET /api/public/images/{image_id}/{size}` with `size` in `large|thumb`.
- Test fixtures (used by all later tasks): `client` (TestClient), `db` (Session), `admin_client` (TestClient with a signed-in admin cookie and `X-Requested-With: XMLHttpRequest`), `make_jpeg(w:int, h:int, orientation:int|None=None, gps:bool=False) -> bytes`.

- [ ] **Step 1: Test setup.** `requirements-dev.txt` = `-r requirements.txt`, `pytest`, plus the HTTP client package Starlette's TestClient asks for (its import error names it). Create database `sonxai_test`. `conftest.py` sets `os.environ["DATABASE_URL"] = os.environ["TEST_DATABASE_URL"]` and a 40-char `SECRET_KEY` **before** importing `app`, runs `Base.metadata.create_all`, and truncates all tables (`TRUNCATE … RESTART IDENTITY CASCADE`) before each test.
- [ ] **Step 2: Write failing tests** in `test_images.py`:
```python
def test_large_photo_is_resized(): r = process_image(make_jpeg(4000, 3000)); assert max(r.width, r.height) == 1600 and Image.open(BytesIO(r.thumb)).size[0] <= 480
def test_orientation_is_applied(): r = process_image(make_jpeg(400, 300, orientation=6)); assert (r.width, r.height) == (300, 400)
def test_metadata_removed(): r = process_image(make_jpeg(400, 300, gps=True)); assert not Image.open(BytesIO(r.large)).getexif()
def test_not_an_image_rejected(): with pytest.raises(ImageError): process_image(b"hello")
def test_heic_message(): with pytest.raises(ImageError, match="Save the photo as JPEG"): process_image(b"\x00\x00\x00\x18ftypheic" + b"\x00" * 64)
def test_image_route(client, db): img = store_image(db, make_jpeg(800, 600), None); db.commit(); r = client.get(f"/api/public/images/{img.id}/thumb"); assert r.status_code == 200 and r.headers["content-type"] == "image/webp" and "immutable" in r.headers["cache-control"]
def test_image_route_404(client): assert client.get("/api/public/images/999/large").status_code == 404 and client.get("/api/public/images/1/huge").status_code == 422
```
- [ ] **Step 3: Run** `cd backend && TEST_DATABASE_URL=postgresql+psycopg://postgres:<pw>@localhost:5432/sonxai_test .venv/Scripts/python -m pytest tests/test_images.py -q` → FAIL (module missing).
- [ ] **Step 4: Implement** `images.py` (Pillow: `ImageOps.exif_transpose`, convert to RGB/RGBA, `thumbnail`, save WebP quality 80 without `exif`), `StoredImage`, `max_photo_mb`, and the route (detect HEIC by `ftypheic`/`ftypheix`/`ftypmif1` at bytes 4–12).
- [ ] **Step 5: Run the tests** → all pass.

### Task 2: Activities data, categories and publishing rules

**Files:**
- Create: `backend/app/activities.py`, `backend/app/routers/admin_activities.py`, `backend/tests/test_activities_admin.py`
- Modify: `backend/app/models.py` (`ActivityCategory`, `Activity`, `ActivityItem`), `backend/app/schemas.py`, `backend/app/main.py` (router + `seed_categories` in lifespan)

**Interfaces:**
- Consumes: `StoredImage`, fixtures from Task 1.
- Produces:
  - Models: `ActivityCategory(id, name: dict, color: str='brand', icon: str, sort_order: int)`; `Activity(id, slug unique, title, summary, story: dict, activity_date: date, category_id → SET NULL, layout: str='gallery', cover_item_id: int|None, is_published: bool, consent_confirmed: bool, published_at, created_at, updated_at, items: ordered by sort_order, cascade delete)`; `ActivityItem(id, activity_id → CASCADE, kind 'photo'|'video', sort_order, caption: dict, alt: dict, image_id → stored_images SET NULL, video_provider, video_ref)`.
  - `activities.seed_categories(db) -> None`, `activities.make_slug(db, title_en: str, exclude_id: int | None = None) -> str`, `activities.publish_error(a: Activity) -> str | None`, `activities.delete_activity(db, a) -> None` (also deletes its `StoredImage` rows), `activities.admin_out(a) -> dict`.
  - Admin API (prefix `/api/admin`, signed-in): `GET|POST /activity-categories`, `PUT|DELETE /activity-categories/{id}`, `POST /activity-categories/reorder {ids}`, `GET|POST /activities`, `GET|PUT|DELETE /activities/{id}`. Activity JSON: `{id, slug, title, summary, story_html, activity_date, category_id, layout, cover_item_id, is_published, consent_confirmed, published_at, photo_count, video_count, cover_image_id, items: []}`.

- [ ] **Step 1: Failing tests** (`admin_client`):
```python
def test_categories_seeded_once(db): seed_categories(db); seed_categories(db); assert [c.name["en"] for c in all_categories(db)] == ["Classroom learning","Arts & culture","Sports","Ceremonies & events","Field trips","Teachers"]
def test_create_activity_is_draft(admin_client): a = create(admin_client, title="Sports day"); assert a["is_published"] is False and a["slug"] == "sports-day" and a["layout"] == "gallery"
def test_same_title_gets_unique_slug(admin_client): create(admin_client, title="Sports day"); assert create(admin_client, title="Sports day")["slug"] == "sports-day-2"
def test_non_latin_title_slug(admin_client): assert create(admin_client, title="ງານກິລາ")["slug"].startswith("activity")
def test_publish_requires_consent(admin_client): a = create(admin_client); r = put(admin_client, a, is_published=True); assert r.status_code == 422 and "Parents agreed" in r.json()["detail"]
def test_publish_with_consent(admin_client): a = create(admin_client); r = put(admin_client, a, is_published=True, consent_confirmed=True); assert r.json()["is_published"] and r.json()["published_at"]
def test_story_html_is_sanitized(admin_client): a = put(admin_client, create(admin_client), story_html={"en": "<p>Hi</p><script>x</script>"}).json(); assert "<script" not in a["story_html"]["en"]
def test_invalid_layout_rejected(admin_client): assert put(admin_client, create(admin_client), layout="grid").status_code == 422
def test_delete_category_keeps_activities(admin_client): c = first_category(admin_client); a = create(admin_client, category_id=c["id"]); admin_client.delete(f"/api/admin/activity-categories/{c['id']}"); assert get(admin_client, a)["category_id"] is None
def test_requires_login(client): assert client.get("/api/admin/activities").status_code == 401
```
- [ ] **Step 2: Run** `pytest tests/test_activities_admin.py -q` → FAIL.
- [ ] **Step 3: Implement** models, schemas (`ActivityIn`: title required non-empty English, `layout: Literal["gallery","story","highlight","slideshow"]`, localized dicts sanitized with the existing `sanitize_content`), service, router; seed in `lifespan` after `create_all`. Slug: ASCII-fold the English title, lowercase, non `[a-z0-9]` → `-`, trim to 80, empty → `activity`, add `-2`, `-3`… until unique. Category delete sets `category_id` to NULL (FK `ondelete="SET NULL"` plus an explicit update).
- [ ] **Step 4: Run** → pass (Task 1 tests still pass).

### Task 3: Photo and video items

**Files:**
- Modify: `backend/app/activities.py`, `backend/app/routers/admin_activities.py`
- Test: `backend/tests/test_activity_items.py`

**Interfaces:**
- Consumes: `store_image`, `ImageError`, models from Task 2.
- Produces: `activities.parse_video_url(url: str) -> tuple[str, str]` (`("youtube", "<11-char id>")` or `("facebook", "<https url>")`, else `ValueError` with `Paste a YouTube or Facebook video link.`); `activities.youtube_thumb(ref) -> str` (`https://i.ytimg.com/vi/<id>/hqdefault.jpg`); API: `POST /activities/{id}/photos` (multipart `file`, one photo per request) → item JSON; `POST /activities/{id}/videos {url}`; `PUT /activity-items/{item_id} {caption, alt}`; `DELETE /activity-items/{item_id}`; `POST /activities/{id}/items/reorder {ids}`; `PUT /activity-items/{item_id}/thumbnail` (multipart, Facebook videos). Item JSON: `{id, kind, sort_order, caption, alt, image: {id, width, height} | null, video: {provider, ref, thumb_url} | null}`.

- [ ] **Step 1: Failing tests:**
```python
def test_upload_photo_appends(admin_client): a = create(admin_client); i1 = upload(admin_client, a); i2 = upload(admin_client, a); assert [i1["sort_order"], i2["sort_order"]] == [0, 1] and i1["image"]["width"] <= 1600
def test_upload_rejects_non_image(admin_client): r = upload_bytes(admin_client, create(admin_client), b"not an image"); assert r.status_code == 415
def test_upload_too_big(admin_client): r = upload_bytes(admin_client, create(admin_client), b"\xff\xd8" + b"0" * (15 * 1024 * 1024 + 1)); assert r.status_code == 413
@pytest.mark.parametrize("url,expected", [("https://www.youtube.com/watch?v=dQw4w9WgXcQ", ("youtube","dQw4w9WgXcQ")), ("https://youtu.be/dQw4w9WgXcQ?t=3", ("youtube","dQw4w9WgXcQ")), ("https://www.youtube.com/shorts/dQw4w9WgXcQ", ("youtube","dQw4w9WgXcQ")), ("https://www.facebook.com/sonxai/videos/123456789/", ("facebook","https://www.facebook.com/sonxai/videos/123456789/")), ("https://fb.watch/abcDEF12/", ("facebook","https://fb.watch/abcDEF12/"))])
def test_parse_video_url(url, expected): assert parse_video_url(url) == expected
@pytest.mark.parametrize("url", ["javascript:alert(1)", "https://example.com/v.mp4", "http://www.youtube.com.evil.com/watch?v=dQw4w9WgXcQ", ""])
def test_bad_video_links_refused(admin_client, url): r = admin_client.post(f"/api/admin/activities/{create(admin_client)['id']}/videos", json={"url": url}); assert r.status_code == 422 and "YouTube or Facebook" in r.json()["detail"]
def test_reorder(admin_client): a = create(admin_client); ids = [upload(admin_client, a)["id"] for _ in range(3)]; admin_client.post(f".../{a['id']}/items/reorder", json={"ids": ids[::-1]}); assert [i["id"] for i in get(admin_client, a)["items"]] == ids[::-1]
def test_delete_item_removes_image(admin_client, db): ...; assert db.get(StoredImage, image_id) is None
def test_delete_activity_removes_images(admin_client, db): ...; assert db.scalar(select(func.count(StoredImage.id))) == 0
def test_cover_falls_back_to_first_photo(admin_client): a = create(admin_client); i = upload(admin_client, a); assert get(admin_client, a)["cover_image_id"] == i["image"]["id"]
```
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** YouTube ids match `^[A-Za-z0-9_-]{11}$`; host must be exactly `youtube.com`, `www.youtube.com`, `m.youtube.com`, `youtu.be`, `facebook.com`, `www.facebook.com`, `m.facebook.com`, `fb.watch`; scheme `https`. Photo upload reads at most `max_photo_mb` MB + 1 byte. **Step 4: Run** → pass.

### Task 4: Public activities API and security headers

**Files:**
- Create: `backend/app/routers/public_activities.py`, `backend/tests/test_activities_public.py`
- Modify: `backend/app/activities.py`, `backend/app/main.py` (router; CSP adds `frame-src https://www.youtube-nocookie.com https://www.facebook.com`)

**Interfaces:**
- Produces: `activities.school_year(d: date) -> int` (start year), `activities.card_out(a) -> dict`, `activities.detail_out(db, a) -> dict`; `GET /api/public/activities?category=<id>&type=all|photo|video&year=<start>&page=<n>&limit=<3|6|12>` → `{items: [card], page, pages, total, years: [int, newest first], categories: [{id, name, color, icon}]}`; `GET /api/public/activities/{slug}` → detail; admin `GET /api/admin/activities/{id}/preview` → detail even when Draft. Card: `{slug, title, summary, date, category: {id,name,color,icon}|null, cover: {id,width,height}|null, photo_count, video_count}`. Detail: card + `{story_html, layout, items: [item JSON], newer: {slug,title}|null, older: {slug,title}|null}`.

- [ ] **Step 1: Failing tests:**
```python
def test_drafts_hidden(client, admin_client): a = create(admin_client); assert client.get("/api/public/activities").json()["total"] == 0 and client.get(f"/api/public/activities/{a['slug']}").status_code == 404
def test_newest_first_and_page_size(client, admin_client): publish_n(admin_client, 13); r = client.get("/api/public/activities").json(); assert len(r["items"]) == 12 and r["pages"] == 2 and r["items"][0]["date"] >= r["items"][1]["date"]
def test_school_year_boundaries(): assert school_year(date(2026, 8, 31)) == 2025 and school_year(date(2026, 9, 1)) == 2026
def test_filter_year(client, admin_client): publish(admin_client, date="2026-08-31"); publish(admin_client, date="2026-09-01"); assert client.get("/api/public/activities?year=2026").json()["total"] == 1
def test_filter_type_video(client, admin_client): publish(admin_client); publish_with_video(admin_client); r = client.get("/api/public/activities?type=video").json(); assert r["total"] == 1 and r["items"][0]["video_count"] == 1
def test_filter_category(client, admin_client): c = first_category(admin_client); publish(admin_client, category_id=c["id"]); publish(admin_client); assert client.get(f"/api/public/activities?category={c['id']}").json()["total"] == 1
def test_detail_newer_older(client, admin_client): ...; assert d["older"]["slug"] == older_slug and d["newer"] is None
def test_activity_without_photos(client, admin_client): a = publish(admin_client); d = client.get(f"/api/public/activities/{a['slug']}").json(); assert d["cover"] is None and d["items"] == []
def test_preview_shows_draft(admin_client): a = create(admin_client); assert admin_client.get(f"/api/admin/activities/{a['id']}/preview").status_code == 200
def test_csp_allows_video_frames(client): csp = client.get("/").headers.get("content-security-policy", ""); assert "frame-src https://www.youtube-nocookie.com https://www.facebook.com" in csp
```
(`test_csp_allows_video_frames` needs `frontend/dist/index.html`; skip it with a clear reason when the build is missing.)
- [ ] **Step 2–4:** run → FAIL, implement, run → pass (all backend tests).

### Task 5: Admin — Activities list, editor and categories

**Files:**
- Create: `frontend/src/admin/activities/ActivitiesPage.tsx` (list + **Categories** tab), `frontend/src/admin/activities/ActivityEditor.tsx`, `frontend/src/admin/activities/api.ts` (query hooks + types)
- Modify: `frontend/src/App.tsx` (`/admin/activities`, `/admin/activities/:id`), `frontend/src/admin/AdminLayout.tsx` (sidebar **Activities**, icon `fa-solid fa-camera-retro`, after Menus & Pages), `frontend/src/lib/types.ts`, `frontend/src/admin/HelpPage.tsx` (section `activities`, `open.to: '/admin/activities'`)

**Interfaces:** Consumes Task 2–4 endpoints. Produces `api.ts`: `useActivities()`, `useActivity(id)`, `useCategories()`, `saveActivity(id, patch)`, types `AdminActivity`, `ActivityItem`, `ActivityCategory`.

- [ ] **Step 1:** List: cover thumb, title, date, category, **Draft**/**Published** badge, photo/video counts, search, category filter, **New activity** (creates a Draft titled "New activity" and opens it).
- [ ] **Step 2:** Editor per spec §5 sketch: **Details** (Title, Date, Category, Summary, Story with the existing `RichTextEditor`), **Settings** (Draft/Published switch, **Preview** → `/admin/preview/activities/:id`, consent tick with the exact wording, **Layout** picker as four visual tiles named per Global Constraints), unsaved-changes guard like the page editor; server errors shown inline (e.g. the consent message).
- [ ] **Step 3:** Categories tab: name, colour from `COLOR_OPTIONS`, icon via `IconPicker`, reorder, delete with confirmation ("Activities in this category keep their photos and become uncategorised").
- [ ] **Step 4:** User manual section (steps for creating, publishing, consent, layouts; how to create the **Gallery** page: Menus & Pages → New menu item → add a Page header and an **Activities** block with *Show: all*).
- [ ] **Step 5: Verify:** `cd frontend && npm run build` → `User manual OK` and build succeeds; in the browser create, edit, publish (refused without consent) and delete an activity.

### Task 6: Admin — photos and videos manager

**Files:**
- Create: `frontend/src/admin/activities/MediaManager.tsx`
- Modify: `frontend/src/admin/activities/ActivityEditor.tsx`

**Interfaces:** Consumes `POST /photos`, `POST /videos`, `PUT/DELETE /activity-items/{id}`, `reorder`, `thumbnail`.

- [ ] **Step 1:** Drop zone + file input `multiple accept="image/jpeg,image/png,image/webp"`; uploads run **3 at a time**, each tile shows its own progress and a per-file error (others continue); copy: "Drag photos here, or click to choose (you can pick many)".
- [ ] **Step 2:** **Add video link** field with the server's message on refusal; YouTube tiles show the thumbnail; Facebook tiles offer **Upload thumbnail**.
- [ ] **Step 3:** Tiles: drag to reorder (pointer + keyboard **Move up/Move down**), caption/short story and screen-reader description (English), **Use as cover** (★), **Delete** with confirmation.
- [ ] **Step 4: Verify:** build passes; in the browser upload 20 photos at once (all arrive, order kept), a portrait phone photo shows upright, reorder survives reload, a bad link shows the message.

### Task 7: Website — Activities block and listing

**Files:**
- Create: `frontend/src/public/blocks/Activities.tsx`, `frontend/src/public/activities/useActivities.ts`, `frontend/src/public/activities/ActivityCard.tsx`
- Modify: `frontend/src/admin/blockSchemas.ts` (block `activities`: eyebrow, title, subtitle, *Show* select per Global Constraints, *Category* via a new field type `activity_category` rendered as a select of categories), `frontend/src/admin/fields.tsx` (that field type), `frontend/src/public/blocks/BlockRenderer.tsx`, `frontend/src/lib/types.ts` (`BlockType` adds `activities`), `frontend/src/lib/i18n.tsx` (website texts: "All", "Photos & videos", "Photos", "Videos", "Show more activities", "No activities yet", photo/video counts)

- [ ] **Step 1:** Card per spec §4.1: cover thumb (3:2, `loading="lazy"`, width/height set), date tab (day large, month short, marigold), category spine colour via `spineClass`, title, summary (2 lines), photo/video counts with icons; ruled-paper month headings in `all` mode; fallback cover when none (ruled paper + category icon).
- [ ] **Step 2:** Filters (`all` mode only): category chips (horizontal scroll on phones), type select, school-year select; state in the URL (`?category=&type=&year=`); **Show more activities** loads the next page (keeps previous cards).
- [ ] **Step 3: Verify:** build passes; a page with the block in each *Show* mode renders on desktop and 375 px width; filters change the URL and survive reload.

### Task 8: Website — activity page, layouts and viewer

**Files:**
- Create: `frontend/src/public/activities/ActivityPage.tsx`, `frontend/src/public/activities/layouts.tsx` (`GalleryLayout`, `StoryLayout`, `HighlightLayout`, `SlideshowLayout`, all `({ activity, onOpen(index) })`), `frontend/src/public/activities/Viewer.tsx`
- Modify: `frontend/src/App.tsx` (public `activities/:slug` in live layout; `/admin/preview/activities/:id` in preview layout)

- [ ] **Step 1:** Page per spec §4.2: board-blue header with framed cover (tilt −1.5°, none with `prefers-reduced-motion`), category, date, title, summary, counts; story ≤ 65ch; chosen layout; **Newer**/**Older** links; document title = activity title.
- [ ] **Step 2:** Layouts per spec §4.3; all single-column below `md`; videos appear as tiles with a play button.
- [ ] **Step 3:** Viewer per spec §4.4: focus trapped, Esc/←/→, swipe (pointer events, 50 px threshold), counter, caption, thumbnail strip ≥ `lg`, `#photo-<n>` in the URL (back button closes), video iframe created only when its slide is open (`youtube-nocookie` / Facebook plugin URLs from Global Constraints), large image loaded on open.
- [ ] **Step 4: Verify:** build passes; each layout with 0, 1 and 25 items; viewer by keyboard only; a shared `#photo-5` link opens that photo; preview shows a Draft; visitor statistics record `/activities/<slug>`.

### Task 9: Translations and statistics integration

**Files:**
- Modify: `frontend/src/admin/TranslationsPage.tsx` (Content translate: an **Activities** group in the left list; each activity shows SlotCards for title, summary, story_html and every item's caption/alt, saved through the Task 2/3 endpoints; Label translate: new part **Activity categories**), `frontend/src/admin/StatsPage.tsx` (`/activities/<slug>` shows the activity title in **Most visited pages**), `frontend/src/admin/HelpPage.tsx` (Translations section mentions both new places), `README.md` (Activities row)

- [ ] **Step 1:** Implement both Translation parts reusing `SlotCard`/`TranslationTable`; saving one card must not discard edits in another (existing `valueKey` rule).
- [ ] **Step 2: Verify:** build passes (`User manual OK`); translate an activity into Lao, open it with the website in Lao and see the translation; category chips show translated names.
