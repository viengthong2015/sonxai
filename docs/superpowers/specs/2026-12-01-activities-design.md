# School Activities — design

Status: **approved** · 2026-12-01

## 1. Intent

The school wants to **show what happens at school**: events and everyday activities of
students and teachers, told through photos (and some videos) with a short story. Each
activity has a title, a date, a description, many photos, and an optional short story per
photo. Visitors (mainly parents and families) browse the activities, filter them, and open one
to see all its photos and the full story.

This replaces the earlier "Gallery" idea: the Gallery *is* the list of activities, browsable by
category and by photos/videos.

### Goals
- Staff can create an activity in one form and upload **many photos at once**.
- Each activity has a title, date, category, short summary, full story, photos, video links,
  and a caption/story per photo.
- Staff choose a **layout** for how photos and text are arranged on the activity's page.
- Visitors see an attractive, fast listing, can **filter** it, and open an activity page with a
  **full-screen viewer** for photos and videos.
- Works well on phones (most parents will visit on a phone).
- Fits the existing site style (school stationery: exercise books, ruled paper, chalkboard blue).

### Non-goals
- Uploading video files (videos are YouTube or Facebook links).
- Comments, likes, ratings, downloads, parent log-in or private albums.
- Face blurring or automatic tagging.

### Anti-goals (would be a failure even if it "works")
- Photos disappearing after a redeploy.
- Slow pages on phones because full-size camera photos are sent.
- Children's location leaking through photo metadata (GPS in phone photos).
- Staff having to assemble each activity page by hand from blocks.

## 2. Constraints (from the current project)
- FastAPI + PostgreSQL + React/Vite/Tailwind; hosted on a free tier where **the disk is wiped on
  redeploy**. The database is the only permanent storage (fonts are already stored there).
- Content is multilingual: English is the source; other languages through **Translations**
  (Label vs Content translation, kept separate from **Languages**).
- Admin wording goes through `at()`/`msg()`; the User manual is checked against real labels at
  build time (`check-manual.mjs`), so every new sidebar screen needs a manual section.
- The public site is built from blocks on menu pages; page routes are `/` and `/:slug`.
- Visitor statistics already count every public page path.

## 3. Approaches considered
| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | A dedicated **Activities** feature: own admin screen, own data, an **Activities** block for any page, and an activity page per activity (`/activities/<slug>`). | Built for the job, consistent look, scales to hundreds of activities. Largest build. |
| B | Each activity is an ordinary (hidden) page made of new "Photo gallery" / "Photo story" blocks, listed by an "Activities list" block. | Reuses the editor and Publish, but floods Menus & Pages, bolts on dates/categories/filters, pages drift in look. |
| C | Upgrade the Image + text block to many photos. | Smallest, but no page per activity and no full story — doesn't meet the need. Dropped. |

The user asked for the best approach and handed over the choice; **A** was chosen by Claude.

## 4. What visitors see

### 4.1 Activities listing (the "Gallery" page, and a strip on the home page)
A new block type **Activities** is added to the page editor. Its options: *Show* (latest 3 /
latest 6 / all with filters), *Category* (all or one), section title/subtitle.
The full listing is a menu page (suggested label: **Activities** or **Gallery**) made of a
Page header + an Activities block set to *all with filters*. The home page can show *latest 3*.

```
 ┌───────────────────────────────────────────────────────────────────────┐
 │ [All] [Classroom] [Arts & culture] [Sports] [Ceremonies] [Trips] …    │  ← category chips (spine colour dot)
 │ [ Photos & videos ▾ ]  [ 2026–2027 ▾ ]                                │  ← type, school year
 ├───────────────────────────────────────────────────────────────────────┤
 │ November 2026  ─────────────────────────────────────────────────────  │  ← month heading on ruled paper
 │ ┃┌──┐───────────────┐  ┃┌──┐───────────────┐  ┃┌──┐───────────────┐   │
 │ ┃│28│  cover photo  │  ┃│20│  cover photo  │  ┃│14│  cover photo  │   │  ← date tab (day / month)
 │ ┃│NOV               │  ┃│NOV               │  ┃│NOV               │   │
 │ ┃└──────────────────┘  ┃└──────────────────┘  ┃└──────────────────┘   │
 │ ┃ Sports day 2026       ┃ Lao language week    ┃ Visit to the farm     │
 │ ┃ Grade 3–5 relay…      ┃ Students read…       ┃ Grade 2 learned…      │
 │ ┃ 📷 24  🎬 1           ┃ 📷 12                ┃ 📷 31  🎬 2           │
 │ ↑ coloured spine = category (same device as the programme cards)      │
 │                         [ Show more activities ]                       │
 └───────────────────────────────────────────────────────────────────────┘
 Phone: 1 column, chips scroll sideways, filters in one row.
```

### 4.2 Activity page `/activities/<slug>`
```
 ┌─────────────────────────── board blue ────────────────────────────────┐
 │  ← All activities                                                     │
 │  ┌────────────────────────────┐   Sports · 28 November 2026           │
 │  │                            │   Sports day 2026                     │
 │  │   cover photo in a white   │   Grade 3–5 relay races, tug of war   │
 │  │   frame, tilted -1.5°      │   and a picnic with families.         │
 │  └────────────────────────────┘   📷 24 photos · 🎬 1 video            │
 └───────────────────────────────────────────────────────────────────────┘
   Full story (rich text, ≤ 65 characters per line, on white)
   Photos and videos in the layout the staff chose (4.3)
   ← Previous activity          Next activity →
```

### 4.3 Layouts (staff pick one per activity; all collapse to one column on phones)
| Layout | For | Sketch |
|---|---|---|
| **Gallery** (default) | Many photos, short captions | justified grid of photos; caption appears in the viewer |
| **Photo story** | A few photos, each with its own story | rows alternating photo-left/text-right, then right/left |
| **Highlight** | One key photo + the rest | one large photo with the story beside it, the rest as a grid below |
| **Slideshow** | A sequence (a ceremony, a process) | one big swipeable slide with its caption under it, thumbnails below |

```
 Gallery              Photo story              Highlight             Slideshow
 ┌──┐┌────┐┌──┐       ┌──────┐ text text       ┌────────┐ story      ┌──────────────┐
 └──┘└────┘└──┘       └──────┘ text            │  big   │ story      │    slide     │
 ┌────┐┌──┐┌───┐      text text ┌──────┐       └────────┘            └──────────────┘
 └────┘└──┘└───┘      text      └──────┘       ┌──┐┌──┐┌──┐┌──┐       caption
                                               └──┘└──┘└──┘└──┘       ▫▫▫▫▫▫▫ thumbs
```

### 4.4 Viewer (lightbox)
Full screen on chalkboard blue; photo fitted to the screen; caption/story and "5 / 24" below;
arrows, swipe on phones, ← → keys, Esc to close; thumbnail strip on wide screens. Videos play
inside the viewer (YouTube "no-cookie" embed or Facebook embed), loaded only when opened.
The address gets `#photo-5`, so a photo can be shared and the back button closes the viewer.

## 5. What staff do (admin)
New sidebar item **Activities**.

**List:** cover thumbnail, title, date, category, status (Draft / Published), photo and video
counts; search and category filter; **New activity**.

**Activity editor:**
```
 ┌ Details ─────────────────────────────┐ ┌ Settings ──────────────────┐
 │ Title  [Sports day 2026            ] │ │ Status  ( ) Draft (•) Published│
 │ Date   [28/11/2026]  Category [Sports▾]│ │ [Preview]                   │
 │ Summary (1–2 sentences) [          ] │ │ ☐ Parents agreed to these   │
 │ Story  [ rich text editor          ] │ │   photos being published    │
 └──────────────────────────────────────┘ │ Layout  [▦][▤][▣][▭]        │
 ┌ Photos & videos ─────────────────────────────────────────────────────┐
 │  ┌ - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - ┐    │
 │  │  Drag photos here, or click to choose (you can pick many)     │    │
 │  └ - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - ┘    │
 │  [+ Add video link]                                                   │
 │  ┌────┐ ┌────┐ ┌────┐ ┌────┐   drag to reorder; each tile:           │
 │  │ ★  │ │    │ │ 🎬 │ │ 72%│   caption / short story, description    │
 │  └────┘ └────┘ └────┘ └────┘   for screen readers, Use as cover, Delete│
 └──────────────────────────────────────────────────────────────────────┘
```
- Many files upload in parallel with progress; each photo is resized on the server.
- **Add video link** accepts YouTube or Facebook video links; the YouTube thumbnail is fetched
  automatically, a Facebook video can get an uploaded thumbnail.
- **Categories** are managed on the same screen (name, colour from the site's accent colours,
  icon). Starting set: Classroom learning, Arts & culture, Sports, Ceremonies & events,
  Field trips, Teachers.

**Translations:** English is written in the editor. Activity titles, summaries, stories and
captions appear under **Translations → Content translate** (a new "Activities" group next to
"Header & footer" and the pages). Category names appear under **Label translate** (a new
"Activity categories" part). Languages stays add/remove only.

## 6. Publishing
Activities are published **one by one** with their own *Draft / Published* switch, not through
the site-wide **Publish** button: activities are added often, and hundreds of photos do not
belong in the site's published snapshots. Changes to a published activity show on the website
as soon as they are saved; to work on it quietly, switch it to Draft. *(Claude's call — see §9.)*
The Activities **block** on a page is ordinary page content and goes live through **Publish**.

## 7. Storage, privacy, performance (Claude's calls)
- **Photos are stored in the database** (survive redeploys). On upload the server (Pillow):
  rotates by EXIF orientation, **removes all metadata (GPS, camera)**, and stores two WebP
  versions: *large* ≤ 1600 px and *thumbnail* ≤ 480 px (≈ 150–350 KB together). Roughly
  3,000–5,000 photos per GB. Accepted: JPEG, PNG, WebP, HEIC is out of scope; max 15 MB per file.
- Served from `/api/public/images/<id>/<large|thumb>` with long caching (images never change).
- Listing and grids use thumbnails with `loading="lazy"`, width/height set to avoid layout
  shift; the viewer loads the large version.
- Videos: YouTube via `youtube-nocookie.com`, Facebook via its video embed; both loaded only
  when a visitor presses play. CSP `frame-src` must allow those two hosts.
- Consent: an activity can't be switched to Published until "Parents agreed…" is ticked.
- Visitor statistics count `/activities/<slug>` automatically; "Most visited pages" shows the
  activity title instead of the path.

## 8. Data (new tables, created on start)
- `stored_images` — id, content_type, width, height, large (bytes), thumb (bytes), size, created_at, uploaded_by.
- `activity_categories` — id, name (localized), color, icon, sort_order.
- `activities` — id, slug (unique), title/summary/story (localized), activity_date, category_id,
  layout, cover_item_id, is_published, consent_confirmed, published_at, created/updated.
- `activity_items` — id, activity_id, kind (photo|video), sort_order, caption (localized),
  alt (localized), image_id, video_provider, video_ref.

API: public `GET /api/public/activities` (filters: category, type, year, page),
`GET /api/public/activities/{slug}`, `GET /api/public/images/{id}/{size}`;
admin CRUD for activities, items (bulk upload, reorder), categories.

## 9. Decisions (approved 2026-12-01, defaults accepted)
1. Edits to a **published** activity appear on the website immediately (§6).
2. The listing page is called **Gallery** in the menu (staff create it in Menus & Pages with a
   Page header + Activities block; the manual explains how).
3. The consent tick is **required** before an activity can be published.
4. The starting categories are seeded once: Classroom learning, Arts & culture, Sports,
   Ceremonies & events, Field trips, Teachers.

## 10. Settled during the builder read-through (Claude's calls)
- **School year** for the year filter runs 1 September – 31 August (Lao school year); shown as "2026–2027".
- **iPhone photos (HEIC):** iOS converts them to JPEG when picked in the browser; a HEIC file that
  arrives anyway gets a clear error ("Save the photo as JPEG and try again").
- **Preview:** *Preview* opens the activity page in the existing preview mode, so staff see a
  Draft activity exactly as visitors will; drafts are never visible on the public site.
- **Cover:** the photo marked "Use as cover", otherwise the first photo.
- **Deleting** an activity deletes its photos from the database after a confirmation.
- Facebook videos use the plain iframe video plugin (no Facebook SDK script).

## 11. Left to the builder
Exact component structure, pagination size (12 per page suggested), slug generation, empty and
error states, admin list sorting, and tests follow the existing project's patterns.
