# backend/app/db/migrations.py
"""Lightweight, idempotent schema upgrades for existing databases.

`Base.metadata.create_all()` only creates *missing tables*; it never adds
columns to tables that already exist.  Every column added to a model after
the first deployment therefore has to be listed here so that a running
instance picks it up on the next restart without a manual ALTER.

Each statement uses `ADD COLUMN IF NOT EXISTS`, so running this on every
start-up is safe (PostgreSQL ≥ 9.6).
"""

import logging

from sqlalchemy import text
from sqlalchemy.engine import Engine

logger = logging.getLogger(__name__)

# (table, column, SQL type incl. default)
_COLUMNS = [
    ("jobs", "progress", "INTEGER DEFAULT 0"),
    ("jobs", "status_message", "TEXT"),
    ("jobs", "progress_detail", "JSON"),
]


def ensure_columns(engine: Engine) -> None:
    """Add any columns from _COLUMNS that the live schema lacks."""
    with engine.begin() as conn:
        for table, column, sql_type in _COLUMNS:
            conn.execute(text(
                f'ALTER TABLE "{table}" ADD COLUMN IF NOT EXISTS "{column}" {sql_type}'
            ))
    logger.info("Schema check complete (%d column(s) verified)", len(_COLUMNS))
