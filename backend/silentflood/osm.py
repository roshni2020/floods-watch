"""Real geography, from OpenStreetMap.

Until now the river network in this project was written by hand: plausible
coordinates and a chainage I assigned. Every ETA on the screen is a difference
of two chainages, so that was the weakest number in the system — and it was
weak in a way nobody could see, which is the worst kind.

This replaces it with the real thing. River centrelines come from OSM, get
stitched into one ordered line per river, and then every gauge and every
settlement is projected onto that line. Its distance from the source becomes its
chainage, and the ETAs follow from actual geography.

The settlements are real OSM places too. What OSM does not have, this module
does not invent: population is only stored when OSM carries the tag, and a
hospital or shelter is recorded as a mapped feature, never as a confirmed active
relief site. Those are different claims and only one of them is supportable.
"""

from __future__ import annotations

import math
from collections import defaultdict
from typing import Iterable

import httpx
from psycopg.types.json import Jsonb

from .db import pool

OVERPASS = "https://overpass-api.de/api/interpreter"

# The corridor this project covers.
BBOX = (27.20, 83.80, 28.45, 86.15)  # south, west, north, east

# OSM names these rivers several ways ("Sun Kosi", "Sun Koshi", "Trishuli Ganga
# River"). Everything downstream keys on the river name, so they are folded onto
# the five canonical names the stations use.
# Which OSM names may supply geometry for each of our rivers.
#
# One canonical river can accept several OSM names, and one OSM name can serve
# more than one of ours. That is not sloppy tagging, it is the river: the Bhote
# Koshi becomes the Sun Koshi, and mappers split it at different points, so the
# stretch past Barhabise is tagged "Sun Kosi" while the reach above Kodari is
# tagged "Bhote Koshi". Restricting the Bhote Koshi to its own name left its
# gauges nine kilometres from the only line on offer.
#
# Candidates are pooled here and the real choice is made further down, by
# whichever line the river's own gauges actually sit on.
RIVER_SOURCE_NAMES: dict[str, set[str]] = {
    "Bhote Koshi": {"bhote koshi", "bhote kosi", "bhotekoshi", "sun kosi", "sun koshi"},
    "Sunkoshi": {"sun kosi", "sun koshi", "sunkoshi", "sunkosi"},
    "Trishuli": {"trishuli", "trishuli river", "trishuli ganga river", "trisuli",
                 "trisuli river"},
    "Melamchi": {"melamchi", "melamchi khola", "melamchi river"},
    "Seti": {"seti", "seti khola", "seti river", "seti gandaki river"},
}


def rivers_for(name: str | None) -> list[str]:
    """Every canonical river an OSM way with this name could belong to."""
    if not name:
        return []
    key = name.strip().lower()
    return [river for river, names in RIVER_SOURCE_NAMES.items() if key in names]


EARTH_KM = 6371.0


# ---------------------------------------------------------------------------
# Geometry
# ---------------------------------------------------------------------------

def haversine_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat1, lon1 = a
    lat2, lon2 = b
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_KM * math.asin(math.sqrt(h))


def _stitch(ways: list[list[tuple[float, float]]], tolerance_km: float = 0.3):
    """Join OSM ways into as few continuous lines as possible.

    A river in OSM is not one object. It is dozens of ways, split wherever a
    bridge or a boundary crosses it, in no particular order and with either end
    first. Chaining them on shared endpoints is what turns that into a line you
    can measure distance along.
    """
    remaining = [list(w) for w in ways if len(w) >= 2]
    lines: list[list[tuple[float, float]]] = []

    while remaining:
        current = remaining.pop()
        extended = True
        while extended:
            extended = False
            for index, candidate in enumerate(remaining):
                for chain, flip in (
                    (candidate, False),
                    (candidate[::-1], True),
                ):
                    if haversine_km(current[-1], chain[0]) <= tolerance_km:
                        current.extend(chain[1:])
                    elif haversine_km(current[0], chain[-1]) <= tolerance_km:
                        current[:0] = chain[:-1]
                    else:
                        continue
                    remaining.pop(index)
                    extended = True
                    break
                if extended:
                    break
        lines.append(current)

    lines.sort(key=len, reverse=True)
    return lines


def _cumulative(line: list[tuple[float, float]]) -> list[float]:
    distances = [0.0]
    for previous, point in zip(line, line[1:]):
        distances.append(distances[-1] + haversine_km(previous, point))
    return distances


def project_onto(line: list[tuple[float, float]], cumulative: list[float],
                 point: tuple[float, float]) -> tuple[float, float, tuple[float, float]]:
    """Distance along the river to the closest point on it, and how far off it is.

    The second number matters as much as the first. A village four kilometres
    from the river is not on the river, and treating it as though it were would
    put a countdown on a place the water will never reach.
    """
    best_km = 0.0
    best_offset = float("inf")
    best_point = line[0]
    for index, vertex in enumerate(line):
        offset = haversine_km(vertex, point)
        if offset < best_offset:
            best_offset = offset
            best_km = cumulative[index]
            best_point = vertex
    return best_km, best_offset, best_point


# ---------------------------------------------------------------------------
# Fetching
# ---------------------------------------------------------------------------

def _overpass(query: str) -> dict:
    response = httpx.post(
        OVERPASS,
        data={"data": query},
        timeout=240,
        headers={"user-agent": "silent-flood/1.0 (hackathon project)"},
    )
    response.raise_for_status()
    return response.json()


def fetch_rivers() -> dict[str, list[list[tuple[float, float]]]]:
    """Every candidate centreline per canonical river, longest first."""
    south, west, north, east = BBOX
    data = _overpass(
        f"""
        [out:json][timeout:180];
        way[waterway=river][name](if: t["name"] != "")({south},{west},{north},{east});
        out geom;
        """
    )

    grouped: dict[str, list[list[tuple[float, float]]]] = defaultdict(list)
    for element in data.get("elements", []):
        tags = element.get("tags") or {}
        matches = rivers_for(tags.get("name")) or rivers_for(tags.get("name:en"))
        if not matches:
            continue
        geometry = [(p["lat"], p["lon"]) for p in element.get("geometry") or []]
        if len(geometry) >= 2:
            for river in matches:
                grouped[river].append(geometry)

    # Every stitched candidate, not just the longest. Picking the longest run
    # is wrong and wrong in a way that hides: "Bhote Koshi" names more than one
    # river in this bbox, and the longest match was a segment 65 km from the
    # gauges. The caller has station coordinates and chooses on those instead.
    return {river: _stitch(ways) for river, ways in grouped.items()}


def fetch_places() -> list[dict]:
    """Settlements, hospitals and shelters in the corridor."""
    south, west, north, east = BBOX
    data = _overpass(
        f"""
        [out:json][timeout:180];
        (
          node[place~"^(city|town|village)$"]({south},{west},{north},{east});
          node[amenity=hospital]({south},{west},{north},{east});
          node[amenity=clinic]({south},{west},{north},{east});
          node[amenity=shelter]({south},{west},{north},{east});
          node[emergency=assembly_point]({south},{west},{north},{east});
        );
        out body;
        """
    )

    places = []
    for element in data.get("elements", []):
        tags = element.get("tags") or {}
        name = tags.get("name:en") or tags.get("name")
        if not name:
            continue
        if tags.get("place") in {"city", "town", "village"}:
            kind = "village"
        elif tags.get("amenity") in {"hospital", "clinic"}:
            kind = "health_post"
        else:
            kind = "shelter"

        population = 0
        raw = tags.get("population")
        if raw and raw.strip().isdigit():
            population = int(raw)

        places.append({
            "osm_id": f"node/{element['id']}",
            "name": name,
            "lat": element["lat"],
            "lon": element["lon"],
            "kind": kind,
            "population": population,
        })
    return places


# ---------------------------------------------------------------------------
# Loading
# ---------------------------------------------------------------------------

def refresh(max_offset_km: float = 2.5, max_station_offset_km: float = 10.0) -> dict:
    """Rebuild river geometry, station chainage and settlements from OSM.

    `max_offset_km` is how far from the centreline a place may sit and still be
    treated as on that river. Everything beyond it is dropped rather than given
    an ETA that would be fiction.

    `max_station_offset_km` is the safety catch on the geometry itself, checked
    before any snapping: it asks "is this even the right river?", not "are my
    coordinates perfect". The wrong-river failure this caught measured 65 km, so
    ten is generous and still decisive. A river that fails keeps whatever
    chainage it already had, and is returned under "rejected" so the failure is
    visible rather than silent.
    """
    candidates = fetch_rivers()
    if not candidates:
        raise RuntimeError("Overpass returned no river geometry")

    # Ground truth: the gauges. Their coordinates are approximately right even
    # though their chainage was not, so the correct centreline for a river is
    # the candidate its own gauges sit on.
    with pool().connection() as conn, conn.cursor() as cur:
        stations = cur.execute(
            "SELECT station_id, name, river, lat, lon FROM stations"
        ).fetchall()

    by_river: dict[str, list[dict]] = defaultdict(list)
    for station in stations:
        by_river[station["river"]].append(station)

    measured: dict[str, tuple[list, list]] = {}
    rejected: dict[str, float] = {}

    for river, lines in candidates.items():
        gauges = by_river.get(river) or []
        if not gauges or not lines:
            continue

        best_line, best_fit = None, float("inf")
        for line in lines:
            cumulative = _cumulative(line)
            worst = max(
                project_onto(line, cumulative, (g["lat"], g["lon"]))[1] for g in gauges
            )
            if worst < best_fit:
                best_line, best_fit = (line, cumulative), worst

        # Refuse rather than corrupt. A centreline that leaves a gauge kilometres
        # off it is the wrong river, and accepting it would rewrite every ETA on
        # that river with confident nonsense. Hand-authored chainage is worse
        # than real geography and far better than wrong geography.
        if best_fit > max_station_offset_km:
            rejected[river] = round(best_fit, 1)
            continue
        measured[river] = best_line

    if not measured:
        raise RuntimeError(
            f"no river centreline fitted its gauges (worst offsets: {rejected})"
        )

    with pool().connection() as conn, conn.cursor() as cur:
        # --- river centrelines, for the map -------------------------------
        cur.execute("TRUNCATE river_geometry")
        for river, (line, cumulative) in measured.items():
            cur.execute(
                "INSERT INTO river_geometry (river, points, length_km) VALUES (%s, %s, %s)",
                # Jsonb, not a bare list: psycopg adapts a list of lists to a Postgres
                # array, and the column is jsonb.
                (river, Jsonb([[lat, lon] for lat, lon in line]), round(cumulative[-1], 2)),
            )

        # --- stations: real chainage, projected onto the real river -------
        station_updates = []
        for station in stations:
            found = measured.get(station["river"])
            if not found:
                continue
            km, offset, snapped = project_onto(
                found[0], found[1], (station["lat"], station["lon"])
            )
            # Snap the gauge onto the river. A river gauge sits on the river by
            # definition, so a hand-placed coordinate several kilometres away is
            # the thing that is wrong, not the centreline. `offset_km` keeps how
            # far it moved, so the correction stays inspectable instead of
            # quietly rewriting the map.
            station_updates.append(
                (round(km, 3), round(offset, 3), snapped[0], snapped[1], station["station_id"])
            )
        cur.executemany(
            "UPDATE stations SET km_downstream = %s, offset_km = %s, lat = %s, lon = %s "
            "WHERE station_id = %s",
            station_updates,
        )

        # --- settlements: real places, real chainage ----------------------
        places = fetch_places()
        rows = []
        for place in places:
            best = None
            for river, (line, cumulative) in measured.items():
                km, offset, _ = project_onto(line, cumulative, (place["lat"], place["lon"]))
                if best is None or offset < best[2]:
                    best = (river, km, offset)
            if best is None or best[2] > max_offset_km:
                continue
            river, km, offset = best
            rows.append((
                place["name"], place["lat"], place["lon"], place["kind"],
                river, round(km, 3), place["population"],
                place["osm_id"], round(offset, 3),
            ))

        # Only the rivers that validated get their settlements replaced; a
        # rejected river keeps the curated list it already had.
        cur.execute(
            "DELETE FROM settlements WHERE osm_id IS NOT NULL AND river = ANY(%s)",
            (list(measured),),
        )
        cur.executemany(
            """
            INSERT INTO settlements
                (name, lat, lon, kind, river, km_downstream, population, osm_id, offset_km)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (name, river) DO UPDATE SET
                lat = EXCLUDED.lat, lon = EXCLUDED.lon, kind = EXCLUDED.kind,
                km_downstream = EXCLUDED.km_downstream,
                population = EXCLUDED.population,
                osm_id = EXCLUDED.osm_id, offset_km = EXCLUDED.offset_km
            """,
            rows,
        )

    return {
        "rivers_accepted": {r: round(c[-1], 1) for r, (_, c) in measured.items()},
        "rivers_rejected": rejected,
        "stations_snapped_to_river": len(station_updates),
        "worst_snap_km": round(max((u[1] for u in station_updates), default=0), 2),
        "settlements_from_osm": len(rows),
        "places_seen": len(places),
    }
