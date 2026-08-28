"""Telemetry generation: the baseline, the control case, and the 26 August surge.

No public archive publishes Nepali river levels at sub-daily resolution. That
absence is precisely why nobody saw the flood coming, and it is also why the
minute-by-minute telemetry here is modelled rather than downloaded. The river
network, the settlements and their positions are real. The gauges are not.

Everything below is deterministic from a fixed seed, so the demo you rehearse
is the demo you give.
"""

from __future__ import annotations

import math
import random
from datetime import datetime, timedelta, timezone

from .db import execute, pool, query_one
from .reference import REPLAY_STATIONS, SETTLEMENTS, STATIONS, STATIONS_BY_ID

SEED = 20250826

# The 26 August 2025 flood on the Bhote Koshi. A surge of roughly nine metres
# arrived at Barhabise inside half an hour, under a clear sky.
EVENT_PEAK_M = 9.0
EVENT_ORIGIN_KM = 2.0          # the wave front as the topmost gauge first sees it
EVENT_WAVE_SPEED_KMH = 12.0
HISTORICAL_EVENT_UTC = datetime(2025, 8, 26, 9, 40, tzinfo=timezone.utc)

# The control case: a Trishuli station that rises just as fast, but in the rain.
# It must never raise an alert. It is the evidence that the rule discriminates
# rather than just firing on any large number.
CONTROL_STATION = 403
CONTROL_RAIN_MM = 21.0


# ---------------------------------------------------------------------------
# Reference data
# ---------------------------------------------------------------------------

def seed_reference() -> tuple[int, int]:
    with pool().connection() as conn, conn.cursor() as cur:
        cur.executemany(
            """
            INSERT INTO stations
                (station_id, name, river, basin, lat, lon, km_downstream, base_level_m)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (station_id) DO UPDATE SET
                name = EXCLUDED.name, river = EXCLUDED.river, basin = EXCLUDED.basin,
                base_level_m = EXCLUDED.base_level_m,
                -- Position and chainage are only reset while they are still the
                -- hand-written ones. Once osm.refresh() has snapped a gauge onto
                -- the real centreline it sets offset_km, and this must not undo
                -- that: the API calls seed_reference() on every startup, so
                -- overwriting here silently reverted the real geography — and
                -- every ETA derived from it — each time the server restarted.
                lat = CASE WHEN stations.offset_km IS NULL
                           THEN EXCLUDED.lat ELSE stations.lat END,
                lon = CASE WHEN stations.offset_km IS NULL
                           THEN EXCLUDED.lon ELSE stations.lon END,
                km_downstream = CASE WHEN stations.offset_km IS NULL
                           THEN EXCLUDED.km_downstream ELSE stations.km_downstream END
            """,
            [tuple(s) for s in STATIONS],
        )
        cur.executemany(
            """
            INSERT INTO settlements (name, lat, lon, kind, river, km_downstream, population)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (name, river) DO UPDATE SET
                lat = EXCLUDED.lat, lon = EXCLUDED.lon, kind = EXCLUDED.kind,
                km_downstream = EXCLUDED.km_downstream, population = EXCLUDED.population
            """,
            [tuple(t) for t in SETTLEMENTS],
        )
    return len(STATIONS), len(SETTLEMENTS)


# ---------------------------------------------------------------------------
# The surge shape
# ---------------------------------------------------------------------------

def surge_offset(t_min: float, peak_m: float) -> float:
    """Metres above baseline, t_min minutes after the wave front arrives.

    Three phases, which is what eyewitness accounts and the few instrumented
    outburst floods on record consistently describe: a short debris-laden
    pulse, then a near-vertical wall, then a long slow recession.
    """
    if t_min < 0:
        return 0.0
    if t_min < 3:
        return 0.45 * (t_min / 3.0)
    if t_min <= 30:
        x = (t_min - 16.0) / 4.2
        return 0.45 + (peak_m - 0.45) / (1.0 + math.exp(-x))
    return 1.6 + (peak_m - 1.6) * math.exp(-(t_min - 30.0) / 38.0)


def station_surge(station_id: int) -> tuple[float, float]:
    """Arrival delay in minutes and attenuated peak height for one station.

    Delay is measured from the topmost gauge on the river, not from the breach,
    because the topmost gauge is the first thing that can possibly know. The
    gap between these numbers is the warning time the project exists to buy:
    Liping sees the wave a full seventy minutes before it reaches Barhabise.
    """
    station = STATIONS_BY_ID[station_id]
    km = station.km_downstream - EVENT_ORIGIN_KM
    delay_min = km / EVENT_WAVE_SPEED_KMH * 60.0
    peak = EVENT_PEAK_M * math.exp(-km / 90.0)
    return delay_min, peak


# ---------------------------------------------------------------------------
# Baseline
# ---------------------------------------------------------------------------

def _baseline_level(station, minutes_ago: int, rng: random.Random) -> float:
    """Calm-weather river level: a daily melt cycle, a slow swell, sensor noise."""
    diurnal = 0.16 * math.sin(minutes_ago / 1440.0 * 2 * math.pi)
    swell = 0.30 * math.sin(minutes_ago / 20160.0 * 2 * math.pi + station.station_id)
    noise = rng.gauss(0.0, 0.012)
    return station.base_level_m + diurnal + swell + noise


def seed_baseline(days: int = 7, interval_seconds: int = 60) -> int:
    """Load calm history for every station, plus the rainy control rise.

    The statement trigger is switched off for this load and the rollup is
    rebuilt in one pass afterwards. Historical backfill is not detection, and
    running a per-statement detector over a week of calm water would only cost
    time. The 26 August replay goes in later with the trigger live — that path
    is the one being demonstrated.
    """
    rng = random.Random(SEED)
    now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    total_minutes = days * 24 * 60
    step_minutes = max(1, interval_seconds // 60)

    control_delay, control_peak = None, None
    rows = 0

    with pool().connection() as conn, conn.cursor() as cur:
        cur.execute("ALTER TABLE gauge_readings DISABLE TRIGGER trg_gauge_readings_detect")
        cur.execute("TRUNCATE gauge_readings, gauge_5min, rainfall, alerts")

        with cur.copy("COPY gauge_readings (station_id, ts, level_m) FROM STDIN") as copy:
            for station in STATIONS:
                for minutes_ago in range(total_minutes, -1, -step_minutes):
                    ts = now - timedelta(minutes=minutes_ago)
                    level = _baseline_level(station, minutes_ago, rng)

                    # The control case: an entirely ordinary monsoon rise on the
                    # Trishuli, centred on now so the river is still visibly
                    # climbing while the room is looking at it.
                    if station.station_id == CONTROL_STATION:
                        level += 1.9 / (1.0 + math.exp(minutes_ago / 25.0))

                    copy.write_row((station.station_id, ts, round(level, 4)))
                    rows += 1

        # Rainfall, hourly. Clear skies everywhere except over the control
        # station, where it has been raining hard all afternoon.
        with cur.copy("COPY rainfall (station_id, ts, precip_mm) FROM STDIN") as copy:
            for station in STATIONS:
                for hours_ago in range(days * 24, -1, -1):
                    ts = now - timedelta(hours=hours_ago)
                    if station.station_id == CONTROL_STATION and hours_ago <= 4:
                        mm = CONTROL_RAIN_MM / 5.0
                    elif hours_ago > 96:
                        mm = max(0.0, rng.gauss(0.4, 0.9))  # last week's monsoon
                    else:
                        mm = 0.0
                    copy.write_row((station.station_id, ts, round(mm, 2)))

        cur.execute("ALTER TABLE gauge_readings ENABLE TRIGGER trg_gauge_readings_detect")

    rebuild_rollup()
    return rows


def rebuild_rollup() -> int:
    """Recompute gauge_5min from scratch. Used after a trigger-less bulk load."""
    return execute(
        """
        TRUNCATE gauge_5min;
        INSERT INTO gauge_5min
            (station_id, bucket, first_level, first_ts, last_level, last_ts, n_readings)
        SELECT
            station_id,
            date_bin('5 minutes', ts, TIMESTAMPTZ '2000-01-01 00:00:00+00') AS bucket,
            (array_agg(level_m ORDER BY ts ASC))[1],
            min(ts),
            (array_agg(level_m ORDER BY ts DESC))[1],
            max(ts),
            count(*)::int
        FROM gauge_readings
        GROUP BY 1, 2
        """
    )


# ---------------------------------------------------------------------------
# The event
# ---------------------------------------------------------------------------

def _event_rows(front_start, minutes_before: int, minutes_after: int, rng):
    """Readings for the four Bhote Koshi gauges across one surge."""
    for station_id in REPLAY_STATIONS:
        station = STATIONS_BY_ID[station_id]
        delay_min, peak = station_surge(station_id)
        for offset in range(-minutes_before, minutes_after + 1):
            ts = front_start + timedelta(minutes=offset)
            level = (
                station.base_level_m
                + 0.16 * math.sin(offset / 1440.0 * 2 * math.pi)
                + rng.gauss(0.0, 0.012)
                + surge_offset(offset - delay_min, peak)
            )
            yield station_id, ts, round(level, 4)


def _replay_through_trigger(cur, rows: list[tuple]) -> None:
    """Feed readings in one five-minute batch at a time, oldest first.

    This is the shape a real telemetry stream has, and the shape the detector
    is meant to be judged on. A single bulk COPY would give the trigger the
    whole flood at once and it would only ever raise the last alert; batching
    by bucket makes it decide the same way it would at three in the morning
    with the readings trickling in.
    """
    batches: dict[datetime, list[tuple]] = {}
    for station_id, ts, level in rows:
        bucket = ts.replace(minute=ts.minute - ts.minute % 5, second=0, microsecond=0)
        batches.setdefault(bucket, []).append((station_id, ts, level))

    for bucket in sorted(batches):
        with cur.copy("COPY gauge_readings (station_id, ts, level_m) FROM STDIN") as copy:
            for row in batches[bucket]:
                copy.write_row(row)


def seed_historical_event() -> int:
    """Replay the real 26 August event at its real date, through the detector.

    This is what makes the claim checkable rather than rhetorical: the same
    trigger, fed the day it actually happened, either fires or it does not. It
    is not part of the live demo — the replay is — but it is the first thing a
    sceptical judge asks for, and the alert rows it leaves behind carry August
    2025 timestamps, so nobody has to take the answer on trust.
    """
    rng = random.Random(SEED + 1)
    rows = list(_event_rows(HISTORICAL_EVENT_UTC, 60, 240, rng))
    with pool().connection() as conn, conn.cursor() as cur:
        window = (
            HISTORICAL_EVENT_UTC - timedelta(hours=2),
            HISTORICAL_EVENT_UTC + timedelta(hours=6),
        )
        cur.execute("DELETE FROM gauge_readings WHERE ts BETWEEN %s AND %s", window)
        # The rollup for the window has to go too. Without this, a second run
        # merges into buckets the first run already filled, and the detector
        # ends up measuring the surge against its own residue instead of
        # against calm water — it under-reports, and it does so quietly.
        cur.execute("DELETE FROM gauge_5min WHERE bucket BETWEEN %s AND %s", window)
        cur.execute("DELETE FROM alerts WHERE ts BETWEEN %s AND %s", window)
        _replay_through_trigger(cur, rows)
    return len(rows)


def replay_now(lead_minutes: int = 40) -> dict:
    """Run the 26 August surge into the live table, ending at this moment.

    The trigger is live. Nothing in the API decides that a flood is happening;
    the rows land, the database works it out, and the alert is already there
    before the frontend asks.

    `lead_minutes` is how far into the surge the replay lands. The default puts
    the wave past the two upstream gauges and still short of Barhabise, which
    is the state worth looking at: two stations shouting, and a town with an
    hour of warning it has never had before.
    """
    rng = random.Random(SEED + 2)
    now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    front_start = now - timedelta(minutes=lead_minutes)

    rows = [
        (station_id, ts, level)
        for station_id, ts, level in _event_rows(front_start, 30, lead_minutes, rng)
        if ts <= now
    ]

    with pool().connection() as conn, conn.cursor() as cur:
        cur.execute(
            "DELETE FROM gauge_readings WHERE station_id = ANY(%s) AND ts >= %s",
            (REPLAY_STATIONS, front_start - timedelta(minutes=30)),
        )
        cur.execute(
            "DELETE FROM gauge_5min WHERE station_id = ANY(%s) AND bucket >= %s",
            (REPLAY_STATIONS, front_start - timedelta(minutes=30)),
        )

        # Replaying 26 August means replaying its sky as well as its river.
        #
        # This is not stagecraft. Live Open-Meteo observations sit in `rainfall`
        # for these same gauges, and on a wet day over the Bhote Koshi they are
        # above the dry ceiling — at which point the detector correctly declines
        # to call the surge silent, because rain would explain it. Leaving real
        # rain under a replayed clear-sky flood does not make the demo harder,
        # it makes it a different event. The zeros below are the event's own
        # weather record, written explicitly so the UI shows a measured 0.0 mm
        # rather than an absence of data.
        cur.execute(
            "DELETE FROM rainfall WHERE station_id = ANY(%s) AND ts > %s",
            (REPLAY_STATIONS, now - timedelta(hours=7)),
        )
        cur.executemany(
            "INSERT INTO rainfall (station_id, ts, precip_mm) VALUES (%s, %s, 0)",
            [
                (station_id, now - timedelta(hours=h))
                for station_id in REPLAY_STATIONS
                for h in range(7)
            ],
        )

        _replay_through_trigger(cur, rows)

    raised = query_one(
        "SELECT count(*) AS n FROM alerts WHERE ts > now() - make_interval(mins => %s)",
        (lead_minutes + 5,),
    )
    return {
        "readings_inserted": len(rows),
        "front_start": front_start.isoformat(),
        "alerts_raised": (raised or {}).get("n", 0),
    }


def clear_alerts() -> int:
    """Reset between rehearsals."""
    return execute("DELETE FROM alerts")
