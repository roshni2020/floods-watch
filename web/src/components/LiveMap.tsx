import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { STATUS_LABEL } from "../api";
import type { Downstream, RiverGeometry, Settlement, StationRate, Status } from "../types";

/**
 * The real map.
 *
 * The rivers drawn here are the same OpenStreetMap centrelines every chainage
 * was measured along, so what a person sees and what the countdowns were
 * computed from cannot drift apart. Drawing a straight line between gauges
 * would have been easier and would have quietly lied about where the water goes.
 *
 * Tiles come from CARTO, not from openstreetmap.org. OSM's own tile servers are
 * volunteer-run and their usage policy does not cover applications: pointing
 * Leaflet at them returned a "403 Access blocked" image in place of the map,
 * which would have appeared mid-demo and looked like our bug. CARTO serves the
 * same OpenStreetMap data and permits this use.
 *
 * Its dark basemap is also designed to be dark, which is better than filtering a
 * bright one until it looks dark — the coloured gauge markers stay the brightest
 * thing on the map, which is the entire job of this view.
 *
 * Either way the view needs a network. If tiles do not arrive the caller swaps in
 * the offline SVG map instead: a flood dashboard that goes blank on bad wifi is
 * not one anyone can rely on, and conference wifi is the least hostile place
 * this would have to work.
 */

const STATUS_COLOUR: Record<Status, string> = {
  alerting: "#d03b3b",
  watch: "#fab219",
  explained: "#199e70",
  normal: "#0ca30c",
  offline: "#6e7b8b",
};

export function LiveMap({
  stations,
  settlements,
  rivers,
  downstream,
  statusFor,
  selected,
  onSelect,
  onTileFailure,
}: {
  stations: StationRate[];
  settlements: Settlement[];
  rivers: RiverGeometry[];
  downstream: Downstream[];
  statusFor: (station: StationRate) => Status;
  selected: number | null;
  onSelect: (id: number) => void;
  onTileFailure: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const overlay = useRef<L.LayerGroup | null>(null);
  const [ready, setReady] = useState(false);

  // The failure callback is held in a ref rather than read from props inside the
  // setup effect. As a dependency it tore the map down and rebuilt it on every
  // single render — the parent passes an inline arrow, so it is a new function
  // each time — and the rebuilt map came up empty because the layer effect had
  // no reason to re-run. The symptom was a map with no gauges on it at all.
  const tileFailure = useRef(onTileFailure);
  useEffect(() => {
    tileFailure.current = onTileFailure;
  }, [onTileFailure]);

  // Create the map once. Re-creating it on every data refresh would reset the
  // pan and zoom every five seconds, which makes it unusable exactly when
  // someone is trying to look closely at something.
  useEffect(() => {
    if (!container.current || map.current) return;

    const instance = L.map(container.current, {
      zoomControl: true,
      attributionControl: true,
      scrollWheelZoom: true,
    }).setView([27.85, 85.4], 9);

    // Esri World Imagery. OSM's own servers return "403 Access blocked" for
    // application use and CARTO now requires an API key; this needs neither, and
    // for a flood it is the better basemap anyway — you can see the valley the
    // water is funnelling down.
    const tiles = L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      { maxZoom: 17, attribution: "Imagery &copy; Esri" },
    );

    // Place names on top of the imagery — satellite alone is beautiful and
    // useless for finding Barhabise.
    L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
      { maxZoom: 17, opacity: 0.9 },
    ).addTo(instance);

    // Two tile errors is enough to call it: one can be a single missing tile at
    // the edge of coverage, a pattern of them means no network.
    let failures = 0;
    tiles.on("tileerror", () => {
      failures += 1;
      if (failures >= 2) tileFailure.current();
    });
    tiles.on("load", () => setReady(true));
    tiles.addTo(instance);

    overlay.current = L.layerGroup().addTo(instance);
    map.current = instance;

    // Leaflet measures its container once, at construction. In a flex/grid
    // layout the panel is often still zero-height at that moment, so the map
    // computes a viewport of nothing: tiles fill in later but the SVG overlay
    // keeps the stale size, and every marker is drawn outside the clip. The
    // symptom is a perfect basemap with no data on it — which is exactly what
    // this was doing, with 214 markers present in the DOM and none on screen.
    const remeasure = () => instance.invalidateSize({ animate: false });
    requestAnimationFrame(remeasure);
    setTimeout(remeasure, 300);

    const observer = new ResizeObserver(remeasure);
    observer.observe(container.current);

    return () => {
      observer.disconnect();
      instance.remove();
      map.current = null;
      overlay.current = null;
    };
    // Created exactly once, for the life of the component.
  }, []);

  // Redraw the data layer whenever anything changes.
  useEffect(() => {
    const instance = map.current;
    const layer = overlay.current;
    if (!instance || !layer) return;
    layer.clearLayers();

    // Which rivers are carrying a surge right now. A river with an alerting
    // gauge on it is drawn as danger, and it is the first thing the eye lands
    // on — this is the whole point of the view.
    const dangerRivers = new Set(
      stations.filter((s) => statusFor(s) === "alerting").map((s) => s.river),
    );

    for (const river of rivers) {
      const danger = dangerRivers.has(river.river);
      const points = river.points as [number, number][];

      if (danger) {
        // A wide soft stroke under the line, so the threatened reach reads as a
        // corridor rather than a hairline on satellite imagery.
        L.polyline(points, { color: "#d03b3b", weight: 11, opacity: 0.28 }).addTo(layer);
      }
      L.polyline(points, {
        color: danger ? "#ff5f5f" : "#5fb3e5",
        weight: danger ? 3.5 : 2,
        opacity: danger ? 0.95 : 0.5,
      })
        .bindTooltip(
          danger
            ? `<b>${river.river}</b> — surge in progress`
            : `${river.river} — ${river.length_km.toFixed(0)} km mapped`,
        )
        .addTo(layer);
    }

    // Settlements below an alerting gauge, and how long each has left.
    const threatened = new Map<number, number>();
    for (const row of downstream) {
      const previous = threatened.get(row.settlement_id);
      if (previous === undefined || row.minutes_remaining < previous) {
        threatened.set(row.settlement_id, row.minutes_remaining);
      }
    }

    for (const place of settlements) {
      const minutes = threatened.get(place.settlement_id);
      const inPath = minutes !== undefined && minutes > 0;
      // Somewhere with under twenty minutes left is drawn as urgently as the
      // gauges are: at that point it is not context, it is the instruction.
      const urgent = inPath && (minutes as number) <= 20;
      L.circleMarker([place.lat, place.lon], {
        radius: urgent ? 9 : inPath ? 7 : 3,
        color: urgent ? "#ffffff" : inPath ? "#ec835a" : "#9aa6b5",
        weight: inPath ? 2 : 1,
        fillColor: urgent ? "#d03b3b" : inPath ? "#ec835a" : "#9aa6b5",
        fillOpacity: inPath ? 0.9 : 0.5,
      })
        .bindTooltip(
          inPath
            ? `<b>${place.name}</b><br>${minutes} minutes until the wave`
            : `${place.name} · ${place.kind.replace("_", " ")}`,
        )
        .addTo(layer);
    }

    for (const station of stations) {
      const status = statusFor(station);
      const isSelected = selected === station.station_id;
      const colour = STATUS_COLOUR[status];

      if (status === "alerting") {
        L.circleMarker([station.lat, station.lon], {
          radius: 18,
          color: colour,
          weight: 1,
          opacity: 0.35,
          fill: false,
        }).addTo(layer);
      }

      L.circleMarker([station.lat, station.lon], {
        radius: isSelected ? 10 : 7,
        color: isSelected ? "#ffffff" : "#151c25",
        weight: 2,
        fillColor: colour,
        fillOpacity: 1,
      })
        .bindTooltip(
          `<b>${station.station}</b><br>${STATUS_LABEL[status]}<br>` +
            `${station.rise_m_per_hr?.toFixed(2) ?? "—"} m/hr · ` +
            `${station.rain_mm_6h?.toFixed(1) ?? "0.0"} mm rain`,
        )
        .on("click", () => onSelect(station.station_id))
        .addTo(layer);
    }
  }, [stations, settlements, rivers, downstream, statusFor, selected, onSelect]);

  // Frame the threatened corridor, not just the alerting gauge.
  //
  // Fitting the two alerting gauges alone zoomed into six kilometres of empty
  // valley: the gauges were on screen but so tightly that nothing around them
  // was, and the settlements in the water's path — the thing a person is
  // actually looking for — were all outside the frame. Fit the whole river
  // instead, gauges and downstream places together.
  const framed = useRef(false);
  useEffect(() => {
    if (!map.current || stations.length === 0) return;

    const alertingRivers = new Set(
      stations.filter((s) => statusFor(s) === "alerting").map((s) => s.river),
    );
    const live = alertingRivers.size > 0;
    if (framed.current && !live) return;
    framed.current = true;

    const points: [number, number][] = [
      ...stations
        .filter((s) => !live || alertingRivers.has(s.river))
        .map((s) => [s.lat, s.lon] as [number, number]),
      ...settlements
        .filter((t) => live && alertingRivers.has(t.river))
        .map((t) => [t.lat, t.lon] as [number, number]),
    ];
    if (points.length === 0) return;

    map.current.fitBounds(L.latLngBounds(points), { padding: [50, 50], maxZoom: 11 });
  }, [stations, settlements, statusFor]);

  return (
    <div className="map-wrap live">
      <div ref={container} className="leaflet-host" />
      {!ready && <div className="map-loading">loading map…</div>}
      <div className="legend" style={{ padding: "0.5rem 0.7rem 0.6rem" }}>
        {(["alerting", "watch", "explained", "normal"] as Status[]).map((status) => (
          <span key={status}>
            <span className={`chip ${status}`}>{STATUS_LABEL[status]}</span>
          </span>
        ))}
        <span style={{ color: "var(--status-serious)" }}>● settlement in the path</span>
      </div>
    </div>
  );
}
