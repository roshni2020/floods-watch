"""Postgres connection pool and schema bootstrap."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from .config import settings

SCHEMA_PATH = Path(__file__).with_name("schema.sql")

_pool: ConnectionPool | None = None


def pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(
            settings().database_url,
            min_size=1,
            max_size=8,
            kwargs={"row_factory": dict_row},
            open=True,
        )
    return _pool


def close_pool() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


def query(sql: str, params: Any = None) -> list[dict[str, Any]]:
    with pool().connection() as conn, conn.cursor() as cur:
        cur.execute(sql, params)
        return cur.fetchall()


def query_one(sql: str, params: Any = None) -> dict[str, Any] | None:
    rows = query(sql, params)
    return rows[0] if rows else None


def execute(sql: str, params: Any = None) -> int:
    with pool().connection() as conn, conn.cursor() as cur:
        cur.execute(sql, params)
        return cur.rowcount


def init_db() -> None:
    """Create every object in schema.sql, then push configured thresholds in.

    Re-running this is safe and is the normal way to pick up a schema edit.
    """
    cfg = settings()
    # A plain connection, not the pool: the DDL runs once at startup and
    # pgcrypto/gen_random_uuid must exist before the tables reference it.
    with psycopg.connect(cfg.database_url, autocommit=True) as conn:
        conn.execute("CREATE EXTENSION IF NOT EXISTS pgcrypto")
        conn.execute(SCHEMA_PATH.read_text(encoding="utf-8"))
        conn.execute(
            """
            UPDATE detector_config SET
                rise_threshold_m_per_hr = %s,
                dry_rain_mm_6h          = %s,
                lookback_minutes        = %s,
                cooldown_minutes        = %s,
                wave_speed_kmh          = %s
            WHERE id
            """,
            (
                cfg.rise_threshold_m_per_hr,
                cfg.dry_rain_mm_6h,
                cfg.lookback_minutes,
                cfg.cooldown_minutes,
                cfg.wave_speed_kmh,
            ),
        )


def health() -> dict[str, Any]:
    """Enough for the UI to tell 'nothing is connected' from 'nothing happened'."""
    try:
        row = query_one(
            """
            SELECT
              (SELECT count(*) FROM stations)      AS stations,
              (SELECT count(*) FROM settlements)   AS settlements,
              (SELECT count(*) FROM gauge_readings) AS readings,
              (SELECT count(*) FROM gauge_5min)    AS buckets,
              (SELECT count(*) FROM rainfall)      AS rainfall,
              (SELECT count(*) FROM quakes)        AS quakes,
              (SELECT count(*) FROM alerts)        AS alerts,
              (SELECT max(ts) FROM gauge_readings) AS latest_reading
            """
        )
        cfg = query_one("SELECT * FROM detector_config WHERE id")
        return {"connected": True, **(row or {}), "detector": cfg}
    except Exception as exc:  # noqa: BLE001 - shown verbatim to the operator
        return {"connected": False, "error": str(exc)}
