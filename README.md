# Sonxai Primary School: Website + CMS

**React + FastAPI + PostgreSQL**

The public website keeps the design of the original `index.html`. All of its content
(menus, pages, sections, header and footer) now comes from the database, and you manage it
from an admin panel.

```
school1/
├── index.html          original static design (kept for reference)
├── backend/            FastAPI API (Python 3.11+)
│   ├── app/
│   │   ├── main.py         app, security middleware, serves the built frontend
│   │   ├── models.py       SQLAlchemy tables
│   │   ├── services.py     draft → publish snapshot logic
│   │   ├── sanitize.py     HTML / URL sanitisation of CMS content
│   │   ├── seed.py         creates tables, seeds the content from index.html, first admin
│   │   └── routers/        auth, public, admin_content, admin_misc
│   └── .env            config (DB URL, secret key, initial admin password)
└── frontend/           React 18 + Vite + TypeScript + Tailwind
    └── src/
        ├── public/         website: layout, header, footer, content blocks
        └── admin/          admin panel: menus, page editor, publish, settings, …
```

## Run it (development)

Prerequisites: Python 3.11+, Node 18+, and PostgreSQL with a database named `sonxai1`.

**1. Backend** (terminal 1)

First-time setup:

```powershell
cd backend
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
copy .env.example .env                  # then edit SECRET_KEY etc.
.venv\Scripts\python -m app.seed        # creates tables, seeds content, creates the admin, publishes v1
```

Start the API (every time):

```powershell
cd backend
.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000
```

> Always use the Python inside `.venv` (as above, or after activating the venv with
> `.venv\Scripts\Activate.ps1`). Your system Python does not have the project's packages
> and fails with `ModuleNotFoundError: No module named 'pydantic_settings'`.
> On macOS/Linux use `.venv/bin/python` instead of `.venv\Scripts\python`.

API docs (development only): http://localhost:8000/api/docs

**2. Frontend** (terminal 2)

```bash
cd frontend
npm install
npm run dev
```

Website: http://localhost:5173 · Admin: http://localhost:5173/admin

The admin username and password are `INITIAL_ADMIN_USERNAME` / `INITIAL_ADMIN_PASSWORD` in
`backend/.env`. After the first login, change the password from the account menu
(top-right) → **Change password**. This account has the built-in **Administrator** role (full access).
When an older installation is upgraded to Users & Roles, every existing account gets the Administrator role
once, so nobody is locked out; give staff narrower roles afterwards under **Users & Roles**.

## Using the admin panel

| Screen | What you can do |
|---|---|
| **Activities** | School events and activities: title, date, category, summary, story, many photos at once (resized, location data removed, stored in the database) and YouTube/Facebook video links, a caption per photo, and one of four layouts (Gallery, Photo story, Highlight, Slideshow). Each activity is published on its own after ticking parents' consent. The **Activities** page block lists them on the website (latest 3/6, or all with filters as the Gallery page); each has its own page with a full-screen viewer. |
| **Visitor statistics** | Visitors and page views of the public website for **Today** (per hour), **Last 7 days** and **Last 30 days** (per day): summary cards with the change against the previous period, an interactive chart, a table of daily counts and the most visited pages. Privacy-friendly: a visitor is counted once per day with an anonymous code that changes daily; no IP addresses are stored, bots and “Do Not Track” visitors are skipped, and data older than 400 days is deleted. |
| **Menus & Pages** | Create, rename, reorder (↑ ↓), hide or delete top-navigation items. A menu is either a **page** (built from content blocks) or a **link** (external URL). Choose which page is the home page. |
| **Edit content** | Build a page from blocks: Hero banner, Page header, Statistics, Feature cards, Call to action, Text section (rich text editor), Image + text, Partners, Application form. Add, insert, reorder, duplicate, hide and delete blocks. Use the **English / ລາວ** switch to edit each language. |
| **Site settings** | School name and logo, Dashboard button, footer text, contact details, social links, application form grades. |
| **Publish** | Your edits are saved as a **draft**. Visitors only see them after you click **Publish**. The publish dialog lists what changed. **Preview draft** shows the unpublished site. |
| **Publish & history** | Every publish is kept as a version. **Restore** loads an old version into the draft; publish it to roll back the live site. |
| **Translations** | Translate from English into the language chosen in **Translate into**. **Label translate**: interface wording (menu names, buttons, form labels, short header/footer labels such as the school name, the Records field and form wording, and the admin panel text). **Content translate**: descriptions and page text (every block of every page, plus footer text, address and search-engine descriptions). Translations apply everywhere; anything not translated shows in English. |
| **Languages** | Only adds or removes languages (e.g. Hmong `hmn`, White Hmong `mww`, Khmer `km`), shows or hides them on the website and orders the language switch. Each language can have its own **font** (WOFF2/WOFF/TTF/OTF, up to 10 MB, stored in the database so it survives redeploys); it is applied automatically wherever that language is shown, on the website and in the admin panel. No translating happens here. |
| **Applications** | Admission requests from the "Apply now" pop-up and the Application form block. Set a status and keep internal notes. |
| **Records** | Individual information about students and teachers (one record per person, by **person type**). Search by name or ID, filter by dropdown values, open a person to see and edit their profile, fill in **forms** (once per person, or many dated entries such as health checks), see who changed what (**History**), archive and restore, delete permanently only after archiving, and **Export CSV** (opens in Excel, Lao text intact). Two people editing the same record at once cannot overwrite each other: the second is asked to reload. What each person may do here (view, add, edit, delete) comes from their role under **Users & Roles**. |
| **Data setup** | Decide what is collected, with no database changes: **Attributes** (fields with a type: text, long text, whole number, number, date, email, phone, yes/no, dropdown, multi-choice, plus limits such as max length or no future dates), **Option sets** (the choices of dropdowns; options in use are turned off, not removed), **Person types** (student, teacher, … and which attributes make up their profile: required, unique such as Student ID, shown in the list, searchable, used as the name) and **Forms** (sections of attributes, required fields, help text, once or many times). Translate all of this wording under **Translations → Label translate → Data collection**. |
| **Users & Roles** | **Users**: add staff accounts, give each one a role and a language, deactivate or delete them, reset passwords. **Roles**: make roles such as "Teacher" or "Translator" and tick, per sidebar screen, what the role may do (**View**, **Create**, **Edit**, **Delete**, and **Publish** or **Manage** where they apply). **View** decides whether the screen appears in the sidebar. Changes apply at once, with no code changes. The built-in **Administrator** role always has full access and cannot be changed or deleted; a role still given to someone cannot be deleted. |

Images are uploaded from any image field (Upload / Library). Allowed formats are PNG, JPEG,
GIF and WebP, up to 5 MB.

## Languages and translation

- **Website content** (pages, menus, settings): edit any page and pick a language in the editor's language switch.
  Each field shows the English text above it with **Copy English** and **Auto-translate**. Website changes appear after **Publish**.
- **Admin panel**: every staff member picks their admin language in the top bar (or on the login page). The choice
  is saved with their account (an administrator can also set it under **Users & Roles**), so it follows them to any
  computer. Translate the admin wording under **Translations → Label translate → Admin panel text**. These translations apply
  immediately (no publishing), because only staff see them. Keep `{placeholders}` such as `{name}` unchanged.
- **Auto-translate (optional)** uses Google Cloud Translation. Without a key the buttons are hidden and you translate by hand.
  To turn it on:
  1. In Google Cloud Console create a project, enable **Cloud Translation API**, and create an **API key**
     (restrict it to the Cloud Translation API). Google requires a billing account; check its current free allowance.
  2. Put the key in `backend/.env`: `GOOGLE_TRANSLATE_API_KEY=your-key` and restart the backend.
  3. If Google uses a different code than yours (e.g. White Hmong `mww` → Google `hmn`), set the language's
     **Auto-translate code** on the **Languages** screen.

  Auto-translate only fills **empty** translations; it never overwrites text a person wrote. Always review machine
  translations before publishing. The key stays on the server and is never sent to browsers.
- **For developers**: admin wording is written in English inside `at('…')` / `msg('…')`. After changing admin text run
  `npm run i18n:extract` (also part of `npm run build`) to refresh `src/admin/catalog.ts`.
- **User manual** (`src/admin/HelpPage.tsx`): button and screen names are written as `**Name**`, plain emphasis as
  `__text__`. `npm run check:manual` (also part of `npm run build`) fails if a `**Name**` no longer exists in the
  admin panel or a sidebar screen has no manual section, so renaming a button means updating the manual too.

## Security

- Passwords are hashed with bcrypt. Login takes the same time whether or not the user exists,
  and an IP is blocked for 15 minutes after 8 failed attempts.
- The session is a signed JWT in an **httpOnly, SameSite=Lax** cookie, so JavaScript cannot
  read it. Changing a password or disabling a user invalidates their existing sessions.
- Roles are enforced by the server on every request, not only by hiding buttons. The permission codes and rules
  live in `backend/app/access.py`. Nobody can give a role or a user more permissions than they have themselves,
  change their own role, or deactivate or delete their own account. An account without a role can do nothing.
- CSRF protection: every write request must send the `X-Requested-With` header, and CORS
  only allows the configured origins.
- All CMS content is sanitised on the server. Rich text goes through an allow-list HTML
  cleaner (nh3), and `javascript:` and other unsafe links are rejected. The public site only
  reads published snapshots.
- Uploads are checked by their actual file bytes, not their extension, and saved under
  random names. SVG is not allowed.
- Security headers are set: CSP on HTML, `X-Frame-Options: DENY`, `nosniff`, and
  `Referrer-Policy`. API docs are disabled outside development.
- The application form has a honeypot field and is rate limited per IP.

## Production

```bash
cd frontend && npm run build          # creates frontend/dist
cd ../backend
# .env: ENVIRONMENT=production, COOKIE_SECURE=true, a new SECRET_KEY, real CORS_ORIGINS
uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1
```

FastAPI serves the built React app from `frontend/dist`, so a single process runs the whole
site. Put it behind HTTPS (for example nginx or Caddy). The login and form rate limiters are
in memory, so if you run several workers, use a shared limiter (Redis or the reverse proxy).

### Deploy to Railway

The repository includes a `Dockerfile` (builds the website, then runs FastAPI, which serves it)
and `railway.json` (tells Railway to use the Dockerfile and check `/api/health`).

1. Push the code to GitHub.
2. Railway → **New Project** → **Deploy from GitHub repo** → choose this repository.
3. In the project: **+ Create** → **Database** → **PostgreSQL**.
4. Open the web service → **Variables** and add:
   `DATABASE_URL` = `${{Postgres.DATABASE_URL}}` (Railway fills in the database address),
   `SECRET_KEY` (32+ random characters), `ENVIRONMENT=production`, `COOKIE_SECURE=true`,
   `INITIAL_ADMIN_USERNAME`, `INITIAL_ADMIN_PASSWORD`.
5. Web service → **Settings** → **Networking** → **Generate Domain** (or add your own domain).
   Leave **Root Directory**, **Build Command** and **Start Command** empty: the Dockerfile has them.

Each push to `main` redeploys. Uploaded images, activity photos and language fonts are stored in
the database, so they survive redeploys; no volume is needed.

### Deploy to Render

[`render.yaml`](render.yaml) describes the whole setup. For a new deploy, open the Render
dashboard → **New → Blueprint**, pick this repository and enter `INITIAL_ADMIN_PASSWORD` when asked.
Render creates the database and generates `SECRET_KEY`.

For a web service created by hand, set these under **Settings** (Root Directory empty):

| Field | Value |
|---|---|
| Build Command | `cd frontend && npm ci && npm run build && cd ../backend && pip install -r requirements.txt` |
| Start Command | `cd backend && python -m app.seed && python -m uvicorn app.main:app --host 0.0.0.0 --port $PORT --proxy-headers --forwarded-allow-ips="*"` |
| Health Check Path | `/api/health` |

and these under **Environment**: `DATABASE_URL` (the Render PostgreSQL **Internal Database URL**,
used as-is), `SECRET_KEY` (32+ random characters), `ENVIRONMENT=production`, `COOKIE_SECURE=true`,
`INITIAL_ADMIN_USERNAME`, `INITIAL_ADMIN_PASSWORD`, `PYTHON_VERSION=3.11.9`.

Do not use the development command (`--reload --port 8000`) on Render: it listens only on
`127.0.0.1`, so Render finds no open port and the deploy times out.

Uploaded images are stored in the database, so no Persistent Disk is needed.

### Deploy to DigitalOcean App Platform

App Platform builds the same `Dockerfile`. Pick the **Singapore** region for both parts (closest to Laos).

1. **Database:** Databases → **Create Database** → PostgreSQL, Singapore. (Copying an existing site:
   restore its `pg_dump` into this database *before* step 2, so the first start finds your content.)
2. **App:** Apps → **Create App** → GitHub → this repository, branch `main`, **Autodeploy** on.
   App Platform detects the Dockerfile. Edit the web service: **HTTP port** `8080` (the Dockerfile
   listens on `$PORT`), **Health check** HTTP path `/api/health`, size 1 GB RAM. Leave the run command empty.
3. **Attach the database** (Add resource → Database → the cluster from step 1).
4. **Environment variables** of the web service: `DATABASE_URL` = `${<database name>.DATABASE_URL}`
   (used as-is: `postgresql://…?sslmode=require` works), `SECRET_KEY` (32+ random characters,
   *Encrypt*), `ENVIRONMENT=production`, `COOKIE_SECURE=true`, `INITIAL_ADMIN_USERNAME`,
   `INITIAL_ADMIN_PASSWORD` (*Encrypt*; used only when the database has no administrators).
5. **Domain:** Settings → Domains → add `sonxay.edu.la` (and `www.sonxay.edu.la`). Either let
   DigitalOcean manage the domain (point the domain's nameservers to `ns1/ns2/ns3.digitalocean.com`)
   or add the CNAME record App Platform shows at your current DNS provider (the bare domain needs a
   provider with CNAME flattening/ALIAS). HTTPS certificates are automatic.

Older versions saved uploaded images in `backend/uploads/`; on startup such files are copied into the
database (`app/media_store.py`), so deploy this version on the old host before dumping its database.

### Deploy to your own server (Vultr, DigitalOcean Droplet, any VPS)

[`deploy/`](deploy/) runs the whole site with Docker on one Linux server: PostgreSQL, the app
(this `Dockerfile`) and Caddy, which serves HTTPS and renews the certificate by itself.

```sh
curl -fsSL https://get.docker.com | sh                     # once: install Docker
git clone https://github.com/viengthong2015/sonxai.git /root/sonxai
cd /root/sonxai/deploy && cp .env.example .env && nano .env   # domain, passwords
docker compose up -d --build                               # start (first build takes a few minutes)
```

Point the domain's A records (`@` and `www`) at the server; HTTPS starts by itself. Open ports
80 and 443 in the firewall. Later: `sh deploy/update.sh` puts the latest `main` live, and
`sh deploy/backup.sh` (run nightly from cron) keeps 14 days of database backups in `/root/backups`.

Useful commands:

- `python -m app.seed --reset-content`: wipe menus, blocks and settings and re-seed the original content.
- Back up the database with `pg_dump sonxai1` (images and fonts are inside it).
