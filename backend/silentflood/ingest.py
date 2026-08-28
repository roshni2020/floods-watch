"""Live ingestion from the two public feeds that need no key and no scraping.

Rainfall is the half of the rule that decides whether a rise is explained, so
it is the one signal that genuinely has to be real. Earthquakes are context: a
tremor upstream is the most common cause of the landslide dams whose failure
produces exactly this kind of clear-sky flood.

Nepal's DHM river page has no API. It is out of scope by design — everything
here is either a no-auth public API or clearly-labelled generated telemetry.
"""

from __future__ import annotations

import csv
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from xml.etree import ElementTree
from math import asin, cos, radians, sin, sqrt

import httpx

from .db import pool
from .reference import STATIONS

# The summary feeds (all_day, all_week) carry almost nothing for Nepal — three
# events in a month — because they only reliably include M4.5+ outside the US.
# The FDSN catalogue takes a bounding box and a magnitude floor and returns the
# real record: about 140 events a year at M3.5+ in this box.
USGS_CATALOG = "https://earthquake.usgs.gov/fdsnws/event/1/query"
OPEN_METEO = "https://api.open-meteo.com/v1/forecast"

# Nepal and the Tibetan headwaters immediately north of it.
NEPAL_BBOX = (26.0, 80.0, 31.0, 89.0)  # lat_min, lon_min, lat_max, lon_max


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r_earth = 6371.0
    p1, p2 = radians(lat1), radians(lat2)
    dp, dl = radians(lat2 - lat1), radians(lon2 - lon1)
    a = sin(dp / 2) ** 2 + cos(p1) * cos(p2) * sin(dl / 2) ** 2
    return 2 * r_earth * asin(sqrt(a))


def nearest_gauge(lat: float, lon: float) -> tuple[int, float]:
    """The gauge a quake is closest to, and how far away it is."""
    station = min(STATIONS, key=lambda s: _haversine_km(lat, lon, s.lat, s.lon))
    return station.station_id, round(_haversine_km(lat, lon, station.lat, station.lon), 1)


def ingest_quakes(days: int = 365, min_mag: float = 3.5) -> int:
    """Earthquakes in and around Nepal, with the gauge each one sits closest to.

    Seismicity is not decoration here, it is the mechanism. The clear-sky floods
    this system exists to catch are usually a landslide dam failing: something
    blocks a river, the water backs up behind it for hours or days, and then the
    blockage goes all at once. Earthquakes are what dislodge the hillside in the
    first place.

    So a tremor near a gauge is not an alert. It is the reason to believe an
    alert when it comes — and the distance to the nearest gauge is what makes
    that judgement possible, which is why it is computed once here rather than
    re-derived every time someone looks.
    """
    lat_min, lon_min, lat_max, lon_max = NEPAL_BBOX
    params = {
        "format": "geojson",
        "starttime": (datetime.now(timezone.utc) - timedelta(days=days)).date().isoformat(),
        "minlatitude": lat_min,
        "maxlatitude": lat_max,
        "minlongitude": lon_min,
        "maxlongitude": lon_max,
        "minmagnitude": min_mag,
        "limit": 20000,
    }
    with httpx.Client(timeout=60) as client:
        payload = client.get(USGS_CATALOG, params=params).raise_for_status().json()

    rows = []
    for feature in payload.get("features", []):
        geometry = feature.get("geometry") or {}
        coordinates = geometry.get("coordinates") or [None, None, None]
        lon, lat, depth = coordinates[0], coordinates[1], coordinates[2]
        props = feature.get("properties") or {}
        mag, time_ms = props.get("mag"), props.get("time")
        if lon is None or lat is None or time_ms is None or mag is None:
            continue
        station_id, km = nearest_gauge(lat, lon)
        rows.append((
            feature["id"],
            datetime.fromtimestamp(time_ms / 1000, tz=timezone.utc),
            lat, lon, depth, mag, props.get("place") or "",
            station_id, km,
        ))

    if rows:
        with pool().connection() as conn, conn.cursor() as cur:
            cur.executemany(
                """
                INSERT INTO quakes
                    (quake_id, ts, lat, lon, depth_km, mag, place,
                     nearest_station_id, nearest_km)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (quake_id) DO UPDATE SET
                    mag = EXCLUDED.mag,
                    nearest_station_id = EXCLUDED.nearest_station_id,
                    nearest_km = EXCLUDED.nearest_km
                """,
                rows,
            )
    return len(rows)


def ingest_rainfall(past_days: int = 2, exclude_stations: set[int] | None = None) -> int:
    """Hourly precipitation over every gauge, in one batched Open-Meteo call.

    `exclude_stations` exists for one reason and it is worth stating plainly:
    the Trishuli control case needs rain on the ground right now, and whether
    it is actually raining at Benighat today is not something the demo can
    arrange. That station keeps its generated rainfall; every other station
    gets the real observation. Which stations were held back is printed by the
    CLI rather than hidden.
    """
    exclude_stations = exclude_stations or set()
    params = {
        "latitude": ",".join(f"{s.lat:.4f}" for s in STATIONS),
        "longitude": ",".join(f"{s.lon:.4f}" for s in STATIONS),
        "hourly": "precipitation",
        "past_days": past_days,
        "forecast_days": 1,
        "timezone": "UTC",
    }
    with httpx.Client(timeout=30) as client:
        payload = client.get(OPEN_METEO, params=params).raise_for_status().json()

    # Open-Meteo returns a bare object for one location and a list for several.
    locations = payload if isinstance(payload, list) else [payload]

    rows = []
    for station, location in zip(STATIONS, locations):
        if station.station_id in exclude_stations:
            continue
        hourly = location.get("hourly") or {}
        for iso, mm in zip(hourly.get("time", []), hourly.get("precipitation", [])):
            if mm is None:
                continue
            ts = datetime.fromisoformat(iso).replace(tzinfo=timezone.utc)
            if ts > datetime.now(timezone.utc):
                continue  # forecast hours are not observations
            rows.append((station.station_id, ts, float(mm)))

    if rows:
        with pool().connection() as conn, conn.cursor() as cur:
            cur.executemany(
                """
                INSERT INTO rainfall (station_id, ts, precip_mm) VALUES (%s, %s, %s)
                ON CONFLICT (station_id, ts) DO UPDATE SET precip_mm = EXCLUDED.precip_mm
                """,
                rows,
            )
    return len(rows)


# ---------------------------------------------------------------------------
# Public-facing sources
# ---------------------------------------------------------------------------

HELPLINES_CSV = Path(__file__).resolve().parents[2] / "data" / "helplines.csv"

# Google News RSS. No key, a certificate that is actually valid, and a real
# article URL on every row.
#
# GDELT was the obvious alternative and it is rejected on purpose: its TLS
# certificate has expired, so reaching it means disabling verification, and a
# flood warning system that accepts unverified TLS is one anybody on the network
# path can feed invented headlines to. That trade is not available here.
GOOGLE_NEWS_RSS = "https://news.google.com/rss/search"

NEWS_QUERIES = [
    "Nepal flood",
    "Nepal landslide",
    "Bhote Koshi OR Sunkoshi OR Melamchi river",
    "Nepal NDRRMA disaster",
]


def load_helplines() -> int:
    """Load emergency contacts from the CSV a person can edit without code.

    Helplines live in a CSV rather than in Python because the person who can
    confirm that 1149 is still the right number is not going to open a source
    file to do it. Every row carries `verified`, and it stays false until a
    human has actually checked — the UI and the agent are both required to say
    so out loud until then.
    """
    if not HELPLINES_CSV.exists():
        return 0

    with HELPLINES_CSV.open(encoding="utf-8") as handle:
        lines = [ln for ln in handle if not ln.lstrip().startswith("#")]
    rows = [
        (
            r["name"], r["number"], r["organisation"], r["scope"],
            r.get("applies_to", ""),
            str(r.get("verified", "")).strip().lower() == "true",
            r.get("source", ""), r.get("note", ""),
        )
        for r in csv.DictReader(lines)
        if r.get("name") and r.get("number")
    ]

    if rows:
        with pool().connection() as conn, conn.cursor() as cur:
            cur.executemany(
                """
                INSERT INTO helplines
                    (name, number, organisation, scope, applies_to, verified, source, note)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (name, number) DO UPDATE SET
                    organisation = EXCLUDED.organisation,
                    scope        = EXCLUDED.scope,
                    applies_to   = EXCLUDED.applies_to,
                    verified     = EXCLUDED.verified,
                    source       = EXCLUDED.source,
                    note         = EXCLUDED.note
                """,
                rows,
            )
    return len(rows)


def ingest_news(limit_per_query: int = 15) -> int:
    """Recent reporting on Nepali floods and landslides.

    Stored so that the agent can only ever cite an article that exists, with the
    URL it came from. An LLM recalling a flood from its training data and
    presenting it as today's news is the specific failure this table prevents.
    """
    rows: list[tuple] = []
    with httpx.Client(timeout=30, follow_redirects=True,
                      headers={"user-agent": "silent-flood/1.0"}) as client:
        for query in NEWS_QUERIES:
            response = client.get(
                GOOGLE_NEWS_RSS,
                params={"q": query, "hl": "en", "gl": "NP", "ceid": "NP:en"},
            )
            response.raise_for_status()
            root = ElementTree.fromstring(response.content)

            for item in root.findall(".//item")[:limit_per_query]:
                link = (item.findtext("link") or "").strip()
                title = (item.findtext("title") or "").strip()
                if not link or not title:
                    continue
                published = item.findtext("pubDate")
                try:
                    ts = parsedate_to_datetime(published) if published else None
                except (TypeError, ValueError):
                    ts = None
                if ts is None:
                    ts = datetime.now(timezone.utc)
                if ts.tzinfo is None:
                    ts = ts.replace(tzinfo=timezone.utc)
                source = (item.findtext("source") or "").strip()
                rows.append((link, ts, title, source, link, query))

    if rows:
        with pool().connection() as conn, conn.cursor() as cur:
            cur.executemany(
                """
                INSERT INTO news (news_id, ts, title, source, url, query)
                VALUES (%s, %s, %s, %s, %s, %s)
                ON CONFLICT (news_id) DO UPDATE SET
                    title = EXCLUDED.title, fetched_at = now()
                """,
                rows,
            )
    return len(rows)


OPEN_METEO_FLOOD = "https://flood-api.open-meteo.com/v1/flood"


def ingest_discharge(start: str = "2025-08-01", end: str | None = None) -> int:
    """Real daily river discharge (GloFAS) at every gauge.

    This is the comparison the whole project rests on. It is genuinely the best
    public river data available for these rivers, and it is a daily mean — so
    the 26 August surge, which arrived and passed inside half an hour, does not
    appear in it at all. Storing it means that claim can be checked on screen
    rather than asserted.
    """
    end = end or datetime.now(timezone.utc).date().isoformat()
    rows: list[tuple] = []

    with httpx.Client(timeout=60, headers={"user-agent": "silent-flood/1.0"}) as client:
        response = client.get(
            OPEN_METEO_FLOOD,
            params={
                "latitude": ",".join(f"{s.lat:.4f}" for s in STATIONS),
                "longitude": ",".join(f"{s.lon:.4f}" for s in STATIONS),
                "daily": "river_discharge",
                "start_date": start,
                "end_date": end,
            },
        )
        response.raise_for_status()
        payload = response.json()

    locations = payload if isinstance(payload, list) else [payload]
    for station, location in zip(STATIONS, locations):
        daily = location.get("daily") or {}
        for day, value in zip(daily.get("time", []), daily.get("river_discharge", [])):
            if value is None:
                continue
            rows.append((station.station_id, day, float(value)))

    if rows:
        with pool().connection() as conn, conn.cursor() as cur:
            cur.executemany(
                """
                INSERT INTO river_discharge (station_id, day, discharge_m3s)
                VALUES (%s, %s, %s)
                ON CONFLICT (station_id, day) DO UPDATE
                    SET discharge_m3s = EXCLUDED.discharge_m3s
                """,
                rows,
            )
    return len(rows)
