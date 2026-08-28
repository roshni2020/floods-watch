"""ClickHouse: the archive, and the questions you can only ask of an archive.

Two databases, two jobs, and the split is not architectural decoration.

Postgres decides whether a flood is happening *right now*. It needs a trigger
that fires inside the same transaction as the reading, a foreign key to the
station, and an alert row that either exists or does not. That is a
transactional job and Postgres is the right tool for it.

ClickHouse answers what has happened across every gauge for years — and it has
to answer fast enough that someone asks a second question. "How often would a
0.5 m/hr threshold have fired?" is a scan over the whole archive, and it is the
question that turns a hand-picked number into an evidence-based one.

Neither database can do the other's job well. Running one of each is the honest
answer, not a hedge.
"""

from __future__ import annotations

import time
from typing import Any

import clickhouse_connect

from .config import settings
from .db import query as pg_query
from .reference import STATIONS

SCHEMA = """
CREATE TABLE IF NOT EXISTS stations (
    station_id    UInt32,
    name          String,
    river         LowCardinality(String),
    basin         LowCardinality(String),
    km_downstream Float32
) ENGINE = ReplacingMergeTree ORDER BY station_id;

CREATE TABLE IF NOT EXISTS gauge_readings (
    station_id UInt32,
    ts         DateTime,
    level_m    Float32
) ENGINE = MergeTree ORDER BY (station_id, ts);

CREATE TABLE IF NOT EXISTS rainfall (
    station_id UInt32,
    ts         DateTime,
    precip_mm  Float32
) ENGINE = MergeTree ORDER BY (station_id, ts);

-- The same five-minute rollup Postgres maintains with a trigger, expressed the
-- way ClickHouse does it: an incremental aggregate that maintains itself on
-- insert. Same idea, same numbers, a different engine's idiom for it.
CREATE MATERIALIZED VIEW IF NOT EXISTS gauge_5min
ENGINE = AggregatingMergeTree ORDER BY (station_id, bucket) AS
SELECT
    station_id,
    toStartOfFiveMinutes(ts) AS bucket,
    argMinState(level_m, ts) AS first_level,
    argMaxState(level_m, ts) AS last_level,
    minState(ts)             AS first_ts,
    maxState(ts)             AS last_ts,
    countState()             AS n_readings
FROM gauge_readings
GROUP BY station_id, bucket;

CREATE OR REPLACE VIEW v_bucket_rate AS
SELECT
    station_id,
    bucket,
    argMinMerge(first_level)                       AS level_start_m,
    argMaxMerge(last_level)                        AS level_end_m,
    minMerge(first_ts)                             AS ts_start,
    maxMerge(last_ts)                              AS ts_end,
    countMerge(n_readings)                         AS readings,
    dateDiff('second', ts_start, ts_end)           AS span_s,
    if(span_s > 0, (level_end_m - level_start_m) * 3600.0 / span_s, 0.0)
                                                   AS rise_m_per_hr
FROM gauge_5min
GROUP BY station_id, bucket;
"""


def connect(database: str | None = "silentflood"):
    cfg = settings()
    return clickhouse_connect.get_client(
        host=cfg.clickhouse_host,
        port=cfg.clickhouse_port,
        username=cfg.clickhouse_user,
        password=cfg.clickhouse_password,
        secure=cfg.clickhouse_secure,
        database=database,
        connect_timeout=15,
        send_receive_timeout=900,
    )


def init() -> None:
    cfg = settings()
    boot = connect(database=None)
    boot.command(f"CREATE DATABASE IF NOT EXISTS {cfg.clickhouse_database}")
    boot.close()

    client = connect()
    for statement in (s.strip() for s in SCHEMA.split(";")):
        if statement:
            client.command(statement)
    client.insert(
        "stations",
        [(s.station_id, s.name, s.river, s.basin, s.km_downstream) for s in STATIONS],
        column_names=["station_id", "name", "river", "basin", "km_downstream"],
    )
    client.close()


def sync_from_postgres(batch: int = 50_000) -> dict[str, int]:
    """Copy the operational tables into the archive.

    A real deployment would stream this off the WAL. For a system this size a
    full copy takes under a second, and a copy you can re-run at any moment is
    worth more during a demo than a pipeline that can fall behind.
    """
    client = connect()
    client.command("TRUNCATE TABLE gauge_readings")
    client.command("TRUNCATE TABLE gauge_5min")
    client.command("TRUNCATE TABLE rainfall")

    moved = {"gauge_readings": 0, "rainfall": 0}
    for table, columns in (
        ("gauge_readings", ["station_id", "ts", "level_m"]),
        ("rainfall", ["station_id", "ts", "precip_mm"]),
    ):
        offset = 0
        while True:
            rows = pg_query(
                f"SELECT {', '.join(columns)} FROM {table} ORDER BY station_id, ts "
                f"LIMIT {batch} OFFSET {offset}"
            )
            if not rows:
                break
            client.insert(
                table,
                [[r[c] for c in columns] for r in rows],
                column_names=columns,
            )
            moved[table] += len(rows)
            offset += batch
    client.close()
    return moved


def bulk_generate(rows: int, fleet: int = 250, interval_seconds: int = 60) -> dict[str, Any]:
    """Generate a national-scale archive server-side, without touching the network.

    Pushing hundreds of millions of rows over HTTP from Python takes hours and
    proves nothing. ClickHouse can generate them itself from `numbers()` in one
    statement, which is both how you would actually do it and the only way it
    fits inside a demo.

    These gauges use ids from 900000 up and are deliberately absent from the
    `stations` table, so they never reach the map or the detector. They exist to
    answer one question — does this hold up at the size of a real national
    network — and they are labelled as synthetic wherever they are counted.
    """
    minutes = max(1, rows // max(fleet, 1))
    client = connect()
    started = time.perf_counter()
    client.command(
        """
        INSERT INTO gauge_readings (station_id, ts, level_m)
        SELECT
            900000 + (number % {fleet:UInt32})                       AS station_id,
            now() - toIntervalSecond(intDiv(number, {fleet:UInt32}) * {step:UInt32}) AS ts,
            3.0
              + 0.35 * sin(intDiv(number, {fleet:UInt32}) / 1440.0 * 2 * pi())
              + 0.90 * sin(intDiv(number, {fleet:UInt32}) / 43200.0 * 2 * pi())
              + (cityHash64(number) % 1000) / 1000.0 * 0.06 - 0.03  AS level_m
        FROM numbers({total:UInt64})
        """,
        parameters={"fleet": fleet, "step": interval_seconds, "total": minutes * fleet},
    )
    elapsed = time.perf_counter() - started
    total = client.query("SELECT count() FROM gauge_readings").first_row[0]
    client.close()
    return {
        "generated": minutes * fleet,
        "synthetic_fleet": fleet,
        "seconds": round(elapsed, 2),
        "total_rows": total,
    }


# ---------------------------------------------------------------------------
# The questions
# ---------------------------------------------------------------------------

def scale() -> dict[str, Any]:
    """How big the archive is, and how long it takes to sweep it."""
    client = connect()
    started = time.perf_counter()
    row = client.query(
        """
        SELECT
            count()                                        AS readings,
            uniqExact(station_id)                          AS gauges,
            countIf(station_id < 900000)                   AS real_readings,
            countIf(station_id >= 900000)                  AS synthetic_readings,
            min(ts)                                        AS first_ts,
            max(ts)                                        AS last_ts
        FROM gauge_readings
        """
    ).first_row
    elapsed_ms = round((time.perf_counter() - started) * 1000, 1)
    size = client.query(
        """
        SELECT sum(bytes_on_disk) FROM system.parts
        WHERE database = currentDatabase() AND active
        """
    ).first_row[0] or 0
    client.close()
    return {
        "readings": row[0],
        "gauges": row[1],
        "real_readings": row[2],
        "synthetic_readings": row[3],
        "first_ts": row[4],
        "last_ts": row[5],
        "bytes_on_disk": int(size),
        "scan_ms": elapsed_ms,
    }


def threshold_sweep() -> list[dict[str, Any]]:
    """What each candidate threshold would have cost, over the whole archive.

    This is the panel that earns ClickHouse its place. The rule currently fires
    at 0.5 m/hr because that number is defensible, not because anyone measured
    it. Sweeping the archive turns it into a choice with evidence under it: a
    threshold that fires ten thousand times a year is an alarm nobody will keep
    listening to, and one that fires twice may be one that misses the third.
    """
    client = connect()
    rows = client.query(
        """
        WITH thresholds AS (
            SELECT arrayJoin([0.25, 0.5, 0.75, 1.0, 1.5, 2.0, 3.0]) AS threshold
        )
        SELECT
            t.threshold                                            AS threshold,
            countIf(r.rise_m_per_hr >= t.threshold)                 AS events,
            uniqExactIf(r.station_id, r.rise_m_per_hr >= t.threshold) AS gauges_involved
        FROM thresholds AS t
        CROSS JOIN (
            SELECT station_id, rise_m_per_hr FROM v_bucket_rate WHERE station_id < 900000
        ) AS r
        GROUP BY t.threshold
        ORDER BY t.threshold
        """
    ).named_results()
    result = [dict(r) for r in rows]
    client.close()
    return result


def station_baseline() -> list[dict[str, Any]]:
    """How fast each river normally moves, so the threshold can stop being global.

    The Bhote Koshi is a steep glacial river and the Trishuli is not; holding
    both to 0.5 m/hr is a compromise, and this is the evidence for replacing it
    with a per-station number derived from that station's own quiet behaviour.
    """
    client = connect()
    rows = client.query(
        """
        SELECT
            s.name                                    AS station,
            s.river                                   AS river,
            r.buckets                                 AS buckets,
            round(r.p50, 3)                           AS p50,
            round(r.p95, 3)                           AS p95,
            round(r.p99, 3)                           AS p99,
            round(r.peak, 2)                          AS peak
        FROM (
            -- The synthetic fleet has to be excluded *before* the aggregate,
            -- not after the join. Leaving it in makes ClickHouse roll up twenty
            -- million buckets it is about to throw away, which turns a
            -- sub-second query into a fifteen-second one.
            SELECT
                station_id,
                count()                    AS buckets,
                quantile(0.50)(rise_m_per_hr) AS p50,
                quantile(0.95)(rise_m_per_hr) AS p95,
                quantile(0.99)(rise_m_per_hr) AS p99,
                max(rise_m_per_hr)            AS peak
            FROM v_bucket_rate
            WHERE station_id < 900000
            GROUP BY station_id
        ) AS r
        INNER JOIN stations AS s ON s.station_id = r.station_id
        ORDER BY p99 DESC
        """
    ).named_results()
    result = [dict(r) for r in rows]
    client.close()
    return result


def health() -> dict[str, Any]:
    try:
        client = connect()
        version = client.query("SELECT version()").first_row[0]
        client.close()
        return {"connected": True, "version": version}
    except Exception as exc:  # noqa: BLE001 - shown verbatim to the operator
        return {"connected": False, "error": str(exc)}
