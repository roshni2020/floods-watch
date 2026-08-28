"""HTTP API.

Deliberately thin. Every endpoint but the demo controls is a `SELECT` against
one of the four views, because the detection logic has to be provably in the
database — if it were in here, "stop the API and it still works" would be a
lie, and that demonstration is the point of the whole project.
"""

from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import Body, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from . import analytics, generate, ingest
from .config import settings
from .db import close_pool, execute, health, init_db, query, query_one

WEB_DIST = Path(__file__).resolve().parents[2] / "web" / "dist"


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    generate.seed_reference()
    yield
    close_pool()


app = FastAPI(title="Silent Flood", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in settings().cors_origins.split(",")],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Reading the river
# ---------------------------------------------------------------------------

@app.get("/api/health")
def get_health() -> dict[str, Any]:
    return health()


@app.get("/api/stations")
def get_stations() -> list[dict[str, Any]]:
    """Every gauge and where it stands right now, from v_station_rate."""
    return query("SELECT * FROM v_station_rate ORDER BY river, km_downstream")


@app.get("/api/rivers")
def get_rivers() -> list[dict[str, Any]]:
    """Real river centrelines from OpenStreetMap, for the map to draw.

    These are the same lines every chainage was measured along, so what the map
    shows and what the ETAs were computed from cannot drift apart.
    """
    return query("SELECT river, points, length_km FROM river_geometry ORDER BY river")


@app.get("/api/settlements")
def get_settlements() -> list[dict[str, Any]]:
    return query("SELECT * FROM settlements ORDER BY river, km_downstream")


@app.get("/api/alerts")
def get_alerts() -> list[dict[str, Any]]:
    return query("SELECT * FROM v_active_alerts")


@app.get("/api/downstream")
def get_downstream() -> list[dict[str, Any]]:
    return query("SELECT * FROM v_downstream")


@app.get("/api/stations/{station_id}/series")
def get_series(station_id: int, hours: int = 3) -> dict[str, Any]:
    """Level and rate of rise for one station, five-minute resolution.

    Rain is returned on the same axis because the two lines together are the
    argument: the river goes up, the rain does not.
    """
    station = query_one("SELECT * FROM v_station_rate WHERE station_id = %s", (station_id,))
    if station is None:
        raise HTTPException(404, f"no station {station_id}")

    series = query(
        """
        SELECT
            g.bucket,
            round(g.last_level::numeric, 3)::float8 AS level_m,
            round(((g.last_level - prev.first_level) * 3600.0
                   / GREATEST(EXTRACT(epoch FROM (g.last_ts - prev.first_ts)), 1))::numeric, 3)
                ::float8 AS rise_m_per_hr
        FROM gauge_5min g
        CROSS JOIN detector_config cfg
        LEFT JOIN LATERAL (
            SELECT p.first_level, p.first_ts
            FROM gauge_5min p
            WHERE p.station_id = g.station_id
              AND p.bucket <= g.bucket
              AND p.bucket >= g.bucket - make_interval(mins => cfg.lookback_minutes)
            ORDER BY p.bucket ASC LIMIT 1
        ) prev ON true
        WHERE g.station_id = %s AND g.bucket > now() - make_interval(hours => %s)
        ORDER BY g.bucket
        """,
        (station_id, hours),
    )
    rain = query(
        """
        SELECT ts, precip_mm FROM rainfall
        WHERE station_id = %s AND ts > now() - make_interval(hours => %s)
        ORDER BY ts
        """,
        (station_id, hours),
    )
    return {"station": station, "series": series, "rain": rain}


@app.get("/api/quakes")
def get_quakes(days: int = 365, max_km: float = 250) -> list[dict[str, Any]]:
    """Seismicity near the gauge network, nearest gauge already attached."""
    return query(
        """
        SELECT q.*, s.name AS nearest_station, s.river
        FROM quakes q
        LEFT JOIN stations s ON s.station_id = q.nearest_station_id
        WHERE q.ts > now() - make_interval(days => %s)
          AND (q.nearest_km IS NULL OR q.nearest_km <= %s)
        ORDER BY q.ts DESC
        """,
        (days, max_km),
    )


# ---------------------------------------------------------------------------
# The public view
#
# The war room speaks in metres per hour. A person standing near a river needs
# three things: am I in the path, how long have I got, who do I call. These
# endpoints answer only those, and never from anything but a stored row.
# ---------------------------------------------------------------------------

@app.get("/api/public")
def get_public() -> dict[str, Any]:
    at_risk = query("SELECT * FROM v_public_risk")
    helplines = query(
        "SELECT * FROM helplines ORDER BY verified DESC, scope, helpline_id"
    )
    return {
        "at_risk": at_risk,
        "people_at_risk": sum(
            r["population"] for r in at_risk if r["minutes_remaining"] > 0
        ),
        "helplines": helplines,
        # Surfaced rather than hidden: if any number on this screen has not been
        # confirmed by a person, whatever renders it has to say so.
        "unverified_helplines": sum(1 for h in helplines if not h["verified"]),
    }


@app.get("/api/news")
def get_news(days: int = 7, limit: int = 20) -> list[dict[str, Any]]:
    """Recent reporting, as stored. Nothing here is generated."""
    return query(
        """
        SELECT news_id, ts, title, source, url, query
        FROM news
        WHERE ts > now() - make_interval(days => %s)
        ORDER BY ts DESC
        LIMIT %s
        """,
        (days, limit),
    )


@app.get("/api/helplines")
def get_helplines() -> list[dict[str, Any]]:
    return query("SELECT * FROM helplines ORDER BY verified DESC, scope, helpline_id")


# ---------------------------------------------------------------------------
# Explaining an alert
# ---------------------------------------------------------------------------

@app.get("/api/alerts/{alert_id}/explain")
def explain_alert(alert_id: str) -> dict[str, Any]:
    """Everything behind one alert, in the order a person would ask for it.

    An officer who is being told to evacuate a village is owed the reasoning,
    not a red dot. This returns the reading that tripped the rule, the rule
    itself, the rain that failed to explain it, and who is downstream.
    """
    alert = query_one("SELECT * FROM v_active_alerts WHERE alert_id = %s", (alert_id,))
    if alert is None:
        raise HTTPException(404, "no such alert in the last 6 hours")

    evidence = query(
        """
        SELECT bucket, round(last_level::numeric, 3)::float8 AS level_m
        FROM gauge_5min
        WHERE station_id = %s AND bucket BETWEEN %s - INTERVAL '45 minutes' AND %s
        ORDER BY bucket
        """,
        (alert["station_id"], alert["ts"], alert["ts"]),
    )
    downstream = query(
        "SELECT * FROM v_downstream WHERE alert_id = %s ORDER BY km_below_gauge",
        (alert_id,),
    )
    config = query_one("SELECT * FROM detector_config WHERE id")

    # Seismic context. Not evidence that this alert is real — the rise and the
    # absent rain are that — but the most common cause of a clear-sky flood is a
    # landslide dam letting go, and what dislodges the hillside is usually a
    # tremor. A quake near this gauge in the preceding days is the difference
    # between "why is the river doing that" and "we know what this is".
    seismic = query(
        """
        SELECT * FROM (
            SELECT
                q.ts, q.mag, q.place,
                -- Distance from this gauge specifically, not from whichever
                -- gauge happens to be nearest the quake. A tremor 30 km above
                -- Kodari is context for Kodari even when it sits marginally
                -- closer to Helambu, and getting that wrong hides exactly the
                -- events worth knowing about.
                round((6371 * 2 * asin(sqrt(
                    power(sin(radians(q.lat - s.lat) / 2), 2)
                    + cos(radians(s.lat)) * cos(radians(q.lat))
                      * power(sin(radians(q.lon - s.lon) / 2), 2)
                )))::numeric, 1)::float8 AS km_from_gauge
            FROM quakes q
            CROSS JOIN stations s
            WHERE s.station_id = %s
              AND q.ts BETWEEN %s - INTERVAL '30 days' AND %s
        ) near
        WHERE km_from_gauge <= 80
        ORDER BY ts DESC
        LIMIT 5
        """,
        (alert["station_id"], alert["ts"], alert["ts"]),
    )

    biggest = max(seismic, key=lambda q: q["mag"] or 0) if seismic else None

    return {
        "alert": alert,
        "seismic": seismic,
        "rule": config,
        "evidence": evidence,
        "downstream": downstream,
        "people_at_risk": sum(d["population"] for d in downstream),
        "reasoning": [
            f"{alert['station']} on the {alert['river']} rose "
            f"{alert['rise_m_per_hr']} m/hr, over the "
            f"{config['rise_threshold_m_per_hr']} m/hr threshold.",
            f"{alert['rain_mm_6h']} mm of rain fell there in the preceding 6 hours, "
            f"under the {config['dry_rain_mm_6h']} mm ceiling — no rainfall explains it.",
            "A rainfall-triggered system sees nothing here, because there is no rainfall.",
            f"{len(downstream)} settlements sit below the gauge on the same river.",
            *(
                # The largest nearby quake, not the most recent one: a M5.2 is
                # what moves a hillside, and a later M3.1 does not make it less
                # relevant.
                [
                    f"A magnitude {biggest['mag']} earthquake struck "
                    f"{biggest['km_from_gauge']} km from this gauge on "
                    f"{biggest['ts']:%d %B} — the usual cause of a clear-sky flood "
                    f"is a landslide dam failing."
                ]
                if biggest
                else []
            ),
        ],
    }


# ---------------------------------------------------------------------------
# Analytics — ClickHouse
#
# Postgres answers "is a flood happening now". These answer "what has happened
# across every gauge, ever" — a different question, a different engine, and the
# one that turns a hand-picked threshold into a measured one.
# ---------------------------------------------------------------------------

@app.get("/api/analytics/scale")
def analytics_scale() -> dict[str, Any]:
    return analytics.scale()


@app.get("/api/analytics/thresholds")
def analytics_thresholds() -> list[dict[str, Any]]:
    """What each candidate threshold would have cost over the whole archive."""
    return analytics.threshold_sweep()


@app.get("/api/analytics/baseline")
def analytics_baseline() -> list[dict[str, Any]]:
    """How fast each river normally moves, per gauge."""
    return analytics.station_baseline()


@app.post("/api/analytics/sync")
def analytics_sync() -> dict[str, int]:
    return analytics.sync_from_postgres()


@app.get("/api/blindspot")
def blindspot(station_id: int = 103) -> dict[str, Any]:
    """What the best available public river data shows for the 26 August flood.

    Nothing. That is the finding, and it is checkable: GloFAS daily discharge at
    Barhabise reads 15.4 m3/s on 26 August 2025 — lower than the day before — on
    the day a nine-metre surge came down that valley. A daily mean cannot hold an
    event that arrives and leaves inside half an hour.

    This endpoint puts that real series next to what our own detector saw, so the
    comparison is made with data rather than with adjectives.
    """
    station = query_one("SELECT name, river FROM stations WHERE station_id = %s", (station_id,))
    if station is None:
        raise HTTPException(404, f"no station {station_id}")

    series = query(
        """
        SELECT day, round(discharge_m3s::numeric, 2)::float8 AS discharge_m3s
        FROM river_discharge
        WHERE station_id = %s AND day BETWEEN DATE '2025-08-18' AND DATE '2025-09-05'
        ORDER BY day
        """,
        (station_id,),
    )
    event_day = next((r for r in series if str(r["day"]) == "2025-08-26"), None)
    surrounding = [r["discharge_m3s"] for r in series if str(r["day"]) != "2025-08-26"]
    baseline = sum(surrounding) / len(surrounding) if surrounding else 0

    # What our own detector recorded that day, from its own alert rows.
    detected = query(
        """
        SELECT round(max(rise_m_per_hr)::numeric, 1)::float8 AS peak_rise, count(*) AS alerts
        FROM alerts WHERE station_id = %s AND ts::date = DATE '2025-08-26'
        """,
        (station_id,),
    )

    return {
        "station": station["name"],
        "river": station["river"],
        "source": "GloFAS daily river discharge, via the Open-Meteo flood API",
        "series": series,
        "event_day": event_day,
        "baseline_mean": round(baseline, 2),
        "detector": detected[0] if detected else None,
        "finding": (
            "The best public river data for this river records a lower flow on the day of "
            "the flood than on the day before it. A daily mean cannot represent a surge "
            "that arrives and passes within half an hour — which is why nobody saw it, and "
            "why this project measures rate of rise on minute-resolution readings instead."
        ),
    }


@app.get("/api/backtest")
def backtest() -> dict[str, Any]:
    """Would this have caught the real 26 August flood?

    The honest way to answer that is not to argue about it. The gauge readings
    for that day were replayed through the same trigger that is running now,
    and whatever it decided is sitting in the alerts table with 2025
    timestamps. This endpoint reads them back.

    The number that matters is the gap between the first alert and the moment
    the wave reached the largest town downstream — that gap is the warning
    nobody got.
    """
    # First alert per station: a gauge escalates as the water keeps climbing,
    # but the moment worth recording is when it first knew.
    rows = query(
        """
        SELECT DISTINCT ON (a.station_id)
               a.ts, s.name AS station, s.km_downstream,
               round(a.rise_m_per_hr::numeric, 2)::float8 AS rise_m_per_hr,
               round(a.rain_mm_6h::numeric, 1)::float8    AS rain_mm_6h,
               (SELECT sum(t.population) FROM settlements t
                 WHERE t.river = s.river AND t.km_downstream > s.km_downstream)::int
                   AS people_below
        FROM alerts a
        JOIN stations s ON s.station_id = a.station_id
        WHERE a.ts < now() - INTERVAL '1 day'
        ORDER BY a.station_id, a.ts
        """
    )
    rows.sort(key=lambda row: row["ts"])
    if not rows:
        return {"ran": False, "alerts": [], "detail": "no historical event loaded"}

    first, last = rows[0], rows[-1]
    for row in rows:
        row["minutes_after_first"] = int((row["ts"] - first["ts"]).total_seconds() // 60)

    return {
        "ran": True,
        "event": "Bhote Koshi, 26 August 2025",
        "alerts": rows,
        "first_alert": first["ts"],
        "first_station": first["station"],
        "last_station": last["station"],
        "lead_minutes": last["minutes_after_first"],
        "people_below_first": first["people_below"] or 0,
    }


# ---------------------------------------------------------------------------
# Demo and operations
# ---------------------------------------------------------------------------

@app.get("/api/config")
def get_config() -> dict[str, Any] | None:
    return query_one("SELECT * FROM detector_config WHERE id")


@app.patch("/api/config")
def set_config(payload: dict[str, float] = Body(...)) -> dict[str, Any] | None:
    """Tune the rule live. Every view reads it, so every number on screen moves."""
    allowed = {
        "rise_threshold_m_per_hr", "dry_rain_mm_6h",
        "lookback_minutes", "cooldown_minutes", "wave_speed_kmh",
    }
    fields = {k: v for k, v in payload.items() if k in allowed}
    if not fields:
        raise HTTPException(400, f"nothing to set; allowed keys are {sorted(allowed)}")
    assignments = ", ".join(f"{k} = %s" for k in fields)
    execute(f"UPDATE detector_config SET {assignments} WHERE id", list(fields.values()))
    return query_one("SELECT * FROM detector_config WHERE id")


@app.post("/api/replay")
def post_replay(lead_minutes: int = 40) -> dict[str, Any]:
    """Run the 26 August surge into the live table. The trigger does the rest."""
    return generate.replay_now(lead_minutes=lead_minutes)


@app.post("/api/alerts/clear")
def post_clear() -> dict[str, int]:
    return {"deleted": generate.clear_alerts()}


@app.post("/api/ingest")
def post_ingest() -> dict[str, int]:
    return {
        "quakes": ingest.ingest_quakes(),
        "rainfall": ingest.ingest_rainfall(),
        "news": ingest.ingest_news(),
        "helplines": ingest.load_helplines(),
    }


# Serve the built frontend from the same origin when it exists, so the whole
# thing is one process and one URL on demo day.
if WEB_DIST.is_dir():
    app.mount("/", StaticFiles(directory=WEB_DIST, html=True), name="web")
