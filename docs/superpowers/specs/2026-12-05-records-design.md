# Student & Teacher Records — design

Status: **approved** · 2026-12-05

## 1. Intent

The school wants to keep **individual information about students and teachers** in the admin
panel, with a structure staff configure themselves instead of a developer: which pieces of
information exist (attributes), their types, dropdown lists, and the forms used to collect them.
The data is about real people, many of them children, so access must later be controlled by
roles; role management itself is a future feature.

Chosen shape (decided with the school): a **person registry**. Students and Teachers are lists of
people; each person has a **profile** and any number of **form entries** filled in for them
(e.g. Registration once, Health check every term).

### Goals
- Staff create, edit and retire **attributes** with a data type and validation.
- Staff manage **option sets** (dropdown lists) and reuse them across attributes.
- Staff build **forms** from attributes (sections, order, required, help text) per person type.
- The registry renders the right input for every attribute automatically, validates on the server
  and stores records safely.
- Adding or removing attributes and forms **never changes the database schema**.
- Every action goes through one **permission check** so role-based access can be added later
  without changing endpoints, screens or data.

### Non-goals (this phase)
- Role management screens and role tables (designed in §6, built later).
- Parents or teachers filling forms on the public website.
- Calculated fields, skip logic ("show B only if A = yes"), file uploads in forms.
- Reports and charts over the data (CSV export is included).

### Anti-goals
- Children's data visible to anyone who should not see it, or kept after it should be deleted.
- A changed or removed attribute silently corrupting or hiding existing records.
- Values that break their attribute's rules getting into the database.
- A schema migration needed to add an attribute.

## 2. Constraints from the current system
- FastAPI + SQLAlchemy 2 + PostgreSQL (JSONB everywhere); tables created by `create_all` at start.
- Authentication: signed httpOnly cookie (JWT) with `token_version`; every admin router has
  `Depends(get_current_user)`; today every active administrator may do everything.
- Admin wording through `at()`/`msg()`; names staff type (attributes, options, forms) are content
  translated in **Translations**; each new sidebar screen needs a User manual section
  (`check-manual.mjs`).
- Draft/Publish applies to the public website only; records are internal admin data (no publish).
- Free hosting with 512 MB RAM: lists must be paginated, never load everything.

## 3. Approaches considered
| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Metadata tables for the structure; each person's profile and each form entry store values in one **JSONB** field keyed by attribute id; server-side validation per type; helper table for unique values. | One row per profile/entry: fast, simple, export-friendly, same pattern as the CMS. Queries by value use JSON operators + GIN index. |
| B | Entity–Attribute–Value: one row per value with typed columns. | DB-level typing per value, but many rows and joins per screen, more code. |
| C | A real table per form (DDL at runtime). | Requires schema changes — the thing to avoid. Dropped. |

Record model: **person registry** (B in the conversation), chosen by the school over one-list-per-form.

## 4. Concepts and data model

```
person_types ──< person_type_attributes >── attributes ──> option_sets ──< options
     │                                          ▲
     ├──< persons ──< entries >── datasets ──< dataset_sections ──< dataset_fields
     │                                │
     └────────────────────────────────┘ (a dataset belongs to one person type)
persons/entries ──< record_history          unique_values (attribute, value) → person
```

| Table | Columns (main) | Notes |
|---|---|---|
| `attributes` | id, code (unique, `a-z0-9_`), name (localized), description (localized), value_type, option_set_id, rules (JSONB), is_archived, created_at, updated_at | The reusable definition of one piece of information. |
| `option_sets` | id, code, name (localized) | A dropdown list. Whether one or several options may be chosen is decided by the attribute's type (`option` / `multi_option`). |
| `options` | id, option_set_id, code (unique in set), label (localized), sort_order, is_active | Values are stored by **code**, so renaming a label never changes data. |
| `person_types` | id, code, name (localized), icon, sort_order | Seeded: **Student**, **Teacher**; staff may add more. |
| `person_type_attributes` | person_type_id, attribute_id, sort_order, required, unique, show_in_list, searchable, is_title | The **profile**: which attributes every person of this type has. `is_title` attributes (e.g. first + last name) form the person's display name. |
| `datasets` | id, code, name (localized), description, person_type_id, repeat (`once` \| `many`), is_active | A form filled for a person. `once`: one entry per person (Registration). `many`: dated entries (Health check). |
| `dataset_sections` | id, dataset_id, title (localized), sort_order | Groups on the form. |
| `dataset_fields` | id, section_id, attribute_id, sort_order, required, help (localized) | The attributes on the form, in order. |
| `persons` | id, person_type_id, values (JSONB), is_archived, created_by_id, updated_by_id, created_at, updated_at | One student/teacher. `values` = `{ "<attribute_id>": value }`. |
| `entries` | id, person_id, dataset_id, entry_date, values (JSONB), created_by_id, updated_by_id, timestamps | One filled form. Unique (person_id, dataset_id) when the dataset repeats `once` (enforced in code + partial unique index). |
| `unique_values` | attribute_id, person_type_id, value_key, person_id — **unique (attribute_id, person_type_id, value_key)** | DB-enforced uniqueness (e.g. Student ID); kept in step with `persons.values` in the same transaction. |
| `record_history` | id, kind (`person` \| `entry`), record_id, person_id, action (`create` \| `update` \| `archive` \| `restore` \| `delete`), changes (JSONB: attribute → [before, after]), user_id, at | Who changed what and when. On permanent delete the history keeps only action/user/time (no values). |

Indexes: GIN (`jsonb_path_ops`) on `persons.values` and `entries.values`; btree on
`persons(person_type_id, is_archived)`, `entries(person_id, dataset_id, entry_date)`.

### Value types and rules (`attributes.value_type`, `attributes.rules`)
| Type | Stored as | Input | Rules (optional) |
|---|---|---|---|
| `text` | string | text field | max_length (default 255), pattern hint none |
| `long_text` | string | textarea | max_length (default 5000) |
| `integer` | integer | number, step 1 | min, max |
| `number` | number | number | min, max, decimals |
| `date` | `YYYY-MM-DD` | date picker | min_date, max_date, `not_future` |
| `email` | lower-cased string | email field | — (format checked) |
| `phone` | string `+856…`/digits | tel field | — (7–15 digits, `+`, spaces, `-` allowed) |
| `yes_no` | true/false | Yes / No switch | — |
| `option` | option code | select (or radios ≤ 5 options) | option set required |
| `multi_option` | list of option codes | checkboxes | option set required |

One Python module validates and normalises every value by type (`records/validation.py`); the
frontend mirrors the same rules for instant feedback but the server is the authority.

### Changing the structure safely
- Attribute `code` and `value_type` **cannot change once any value exists** (create a new attribute
  instead); name, description and rules can.
- Removing an attribute from a form or profile only hides it there; values stay in the record.
- **Archiving** an attribute hides it from forms; existing values remain readable. Hard delete
  only when no value uses it.
- Options in use are **deactivated**, not deleted; old records still show their label.
- Tightening a rule (e.g. new max) applies on the next save of a record, not retroactively.

## 5. What staff see

Sidebar (two new items):
- **Records** — the registry, for everyone allowed to view data.
- **Data setup** — attributes, option sets, person types and forms (needs *manage data structure*).

**Records**
```
 Records   [ Students ▾ ]                              [+ New student]  [Export CSV]
 [ Search name or ID…      ] [ Grade ▾ ] [ Show archived ☐ ]
 ┌──────────────┬───────────┬────────┬────────────┬──────────────┐
 │ Student ID   │ Name      │ Grade  │ Updated    │              │   ← columns = attributes
 │ STU-0012     │ Somchai K │ Grade 3│ 2 Dec 2026 │ Open →       │     marked "show in list"
 └──────────────┴───────────┴────────┴────────────┴──────────────┘   25 per page
```
**Person page** — profile card (all profile attributes, Edit) + one panel per form of that type:
`once` forms show their single entry (Fill in / Edit); `many` forms show a dated list
(+ Add entry). History tab: who changed what, when.

**Form screen** — rendered from the dataset: sections as cards, the right input per type,
required marks, help text, inline errors from the server, Save / Cancel, unsaved-changes guard.

**Data setup** (tabs)
- **Attributes**: list (name, code, type, used in N forms), New/Edit drawer with type-specific rule
  fields and a live preview of the input; Archive.
- **Option sets**: sets with their options (add, rename, reorder, deactivate).
- **Person types**: Student/Teacher/…; their **profile** = ordered attributes with Required,
  Unique, Show in list, Searchable switches.
- **Forms**: form builder — name, person type, Once/Many; sections; drag or Move up/down
  attributes from a picker; per-field Required and help; **Preview** shows the real form.

All screens follow the existing admin look (cards, `PageTitle`, `Badge`, `Toggle`, `Modal`), are
usable by keyboard and at phone width, and every label goes through `at()`/`msg()`.

## 6. Permissions (role-ready)

**Catalog (in code, `records/permissions.py`):**
- Global: `records.setup` — manage attributes, option sets, person types, forms.
- Per person type: `records.view`, `records.create`, `records.edit`, `records.delete`
  (delete = archive and permanent delete; restore needs edit).
- Per dataset (optional narrowing): the same four actions on one form's entries.

**One check:** `authorize(user, action, *, person_type_id=None, dataset_id=None) -> bool` and a
FastAPI dependency `require(action, ...)`. Every records endpoint uses them; nothing calls
`get_current_user` alone. **Today** `authorize` returns True for every active administrator
(the current behaviour). `GET /api/auth/me` gains `permissions` (today: all), and the admin
screens hide buttons the user may not use.

**Future role tables (designed now, created with the role feature):**
`roles(id, name, description)`, `role_permissions(role_id, permission, person_type_id NULL,
dataset_id NULL)`, `user_roles(user_id, role_id)`, plus `users.is_superadmin`. Only the body of
`authorize` and the `/me` permission list change; endpoints, screens and data stay as they are.

## 7. Integrity, privacy, security
- All values validated and normalised on the server; unknown attribute ids rejected; required
  fields enforced; unique values enforced by the database (`unique_values`).
- Writes are transactional: values, unique keys and history in one commit.
- **Optimistic locking:** saves send the record's `updated_at`; a stale save gets 409 "Someone
  else changed this record. Reload to see their changes." — two staff can't overwrite each other.
- History records every change (attribute, old → new, user, time).
- Archive (soft delete, reversible) and **Delete permanently** (removes values and entries;
  history keeps only that it happened, by whom, when) — supports deleting a child's data on request.
- Records endpoints are admin-only, never cached (`Cache-Control: no-store`, already applied to
  `/api/admin`), never exposed publicly; CSV export is a separate permission check (`records.view`)
  and escapes cells that start with `= + - @` (spreadsheet formula injection).
- Lists are paginated server-side (25 per page); search on attributes marked *searchable* uses
  case-insensitive matching on the JSONB value.

## 8. Translations
Attribute names/descriptions, option labels, person type names, form names/sections/help are
**labels**: a new **Label translate → Data collection** part. Values typed into records are not
translated. Forms render labels in the admin's language (English fallback).

## 9. Decisions (approved 2026-12-05, defaults accepted)
1. Staff **may add more person types**; Student and Teacher are seeded.
2. **No import** this phase (a CSV import can be added later on top of the same validation).
3. **Delete permanently** only for archived records, by anyone with delete permission; no waiting period.

## 10. Settled during the builder read-through (Claude's calls)
- **Display name** of a person = the profile attributes marked *title*, joined with a space
  (fallback "Student #12").
- **No automatic ID numbers** this phase: staff type IDs (e.g. Student ID) and the *unique* switch
  guarantees no duplicates.
- A form may use any attribute, also one that is in the profile; an **entry keeps its own values**
  (what was true on that date, e.g. weight at a health check). The profile holds the current facts.
- `entry_date` defaults to today; for *once* forms it is shown as "Filled in on".
- **CSV export**: per person type (profiles, one row per person) and per form (entries, one row per
  entry with the person's display name and ID columns first). Option codes are exported as labels.
- A narrower dataset permission wins over the person-type permission when both exist (future
  roles); today all checks pass.
- Permanent delete also removes the person's entries and unique keys; it requires that the record
  is archived first (two deliberate steps).

## 11. Left to the builder
Component structure, exact API paths (under `/api/admin/records/…`), drawer vs modal choices,
pagination size, empty/error states, and tests follow the project's existing patterns.
