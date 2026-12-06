"""Columns that newer versions add to tables created by older versions.

`Base.metadata.create_all` creates missing tables but never changes existing ones, so each new
column of an existing table is added here. It runs on every start: a column or index that already
exists is skipped without touching the table (ALTER TABLE would lock it even with IF NOT EXISTS).
"""
from sqlalchemy import Engine, text

# (table, column, definition)
COLUMNS = (
    # Media library images live in the database (media_store.py).
    ("media", "data", "BYTEA"),
    # Users & Roles (access.py). The roles table itself comes from create_all; a roles table made
    # while the feature was being built lacks is_system.
    ("roles", "is_system", "BOOLEAN NOT NULL DEFAULT FALSE"),
    ("users", "role_id", "INTEGER REFERENCES roles(id)"),
    ("users", "language", "VARCHAR(16)"),
)
# (index name, table, column)
INDEXES = (("ix_users_role_id", "users", "role_id"),)


def upgrade_schema(engine: Engine) -> None:
    with engine.begin() as conn:
        for table, column, definition in COLUMNS:
            exists = conn.scalar(
                text("SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = :t AND column_name = :c"),
                {"t": table, "c": column},
            )
            if not exists:
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {column} {definition}"))
        for name, table, column in INDEXES:
            exists = conn.scalar(
                text("SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = :n"),
                {"n": name},
            )
            if not exists:
                conn.execute(text(f"CREATE INDEX IF NOT EXISTS {name} ON {table} ({column})"))
