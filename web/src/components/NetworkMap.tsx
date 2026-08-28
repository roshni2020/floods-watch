import { useMemo, useState } from "react";
import { STATUS_ICON, STATUS_LABEL } from "../api";
import type { Downstream, Settlement, StationRate, Status } from "../types";

/**
 * The gauge network, drawn from coordinates alone.
 *
 * There are no map tiles here and that is deliberate. A tile layer is a
 * network request to somebody else's server, and this screen has to keep
 * working on conference wifi, on a field connection, and in a district office
 * with no internet at all. Rivers are drawn as polylines through the gauges
 * and settlements that sit on them, ordered by their distance downstream —
 * which is the only spatial fact the warning actually depends on.
 */

const W = 760;
const H = 400;
const PAD = 34;

interface Node {
  lat: number;
  lon: number;
  km: number;
}

export function NetworkMap({
  stations,
  settlements,
  downstream,
  statusFor,
  selected,
  onSelect,
}: {
  stations: StationRate[];
  settlements: Settlement[];
  downstream: Downstream[];
  statusFor: (station: StationRate) => Status;
  selected: number | null;
  onSelect: (id: number) => void;
}) {
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);

  const project = useMemo(() => {
    const points: Node[] = [...stations, ...settlements].map((p) => ({
      lat: p.lat,
      lon: p.lon,
      km: 0,
    }));
    if (points.length === 0) {
      return { x: () => W / 2, y: () => H / 2 };
    }
    const lats = points.map((p) => p.lat);
    const lons = points.map((p) => p.lon);
    const [latMin, latMax] = [Math.min(...lats), Math.max(...lats)];
    const [lonMin, lonMax] = [Math.min(...lons), Math.max(...lons)];

    // Longitude degrees are shorter than latitude degrees this far north.
    // Correcting for it is the difference between rivers that run the way they
    // run and rivers that look stretched sideways.
    const midLat = ((latMin + latMax) / 2) * (Math.PI / 180);
    const lonScale = Math.cos(midLat);
    const spanX = Math.max((lonMax - lonMin) * lonScale, 1e-6);
    const spanY = Math.max(latMax - latMin, 1e-6);
    const scale = Math.min((W - PAD * 2) / spanX, (H - PAD * 2) / spanY);
    const offX = (W - spanX * scale) / 2;
    const offY = (H - spanY * scale) / 2;

    return {
      x: (lon: number) => offX + (lon - lonMin) * lonScale * scale,
      y: (lat: number) => offY + (latMax - lat) * scale,
    };
  }, [stations, settlements]);

  // Settlements that currently sit below an alerting gauge, and how long they
  // have. The map is where "who is downstream" stops being abstract.
  const threatened = useMemo(() => {
    const map = new Map<number, number>();
    for (const row of downstream) {
      const previous = map.get(row.settlement_id);
      if (previous === undefined || row.minutes_remaining < previous) {
        map.set(row.settlement_id, row.minutes_remaining);
      }
    }
    return map;
  }, [downstream]);

  // Four Bhote Koshi gauges sit inside about twenty kilometres, and the
  // Sunkoshi confluence brings a fifth river's gauges into the same corner of
  // the frame, so at national scale the labels land on top of each other.
  //
  // Staggering within a river is not enough — the collisions that matter are
  // between rivers. Each label is placed at the first vertical offset that does
  // not overlap one already placed, working outward from the point it names.
  const labelOffset = useMemo(() => {
    const CANDIDATES = [3.5, -8, 15, -19, 26, -30];
    const placed: { x: number; y: number; w: number }[] = [];
    const offsets = new Map<number, number>();

    for (const station of [...stations].sort((a, b) => project.y(a.lat) - project.y(b.lat))) {
      const x = project.x(station.lon);
      const y = project.y(station.lat);
      const w = station.station.split(" / ")[0].length * 5.6;

      const chosen =
        CANDIDATES.find((dy) =>
          placed.every(
            (box) => Math.abs(box.y - (y + dy)) > 9 || Math.abs(box.x - x) > (box.w + w) / 2 + 12,
          ),
        ) ?? CANDIDATES[0];

      offsets.set(station.station_id, chosen);
      placed.push({ x, y: y + chosen, w });
    }
    return offsets;
  }, [stations, project]);

  const rivers = useMemo(() => {
    const byRiver = new Map<string, Node[]>();
    const push = (river: string, node: Node) => {
      const list = byRiver.get(river) ?? [];
      list.push(node);
      byRiver.set(river, list);
    };
    for (const s of stations) push(s.river, { lat: s.lat, lon: s.lon, km: s.km_downstream });
    for (const t of settlements) push(t.river, { lat: t.lat, lon: t.lon, km: t.km_downstream });
    return [...byRiver.entries()].map(([river, nodes]) => ({
      river,
      nodes: nodes.sort((a, b) => a.km - b.km),
    }));
  }, [stations, settlements]);

  return (
    <div className="map-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Gauge network">
        {rivers.map(({ river, nodes }) => (
          <polyline
            key={river}
            points={nodes.map((n) => `${project.x(n.lon)},${project.y(n.lat)}`).join(" ")}
            fill="none"
            stroke="var(--rule-strong)"
            strokeWidth={2.5}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}

        {settlements.map((t) => {
          const minutes = threatened.get(t.settlement_id);
          const atRisk = minutes !== undefined && minutes > 0;
          return (
            <circle
              key={t.settlement_id}
              cx={project.x(t.lon)}
              cy={project.y(t.lat)}
              r={atRisk ? 4 : 2.4}
              fill={atRisk ? "var(--status-serious)" : "var(--ink-faint)"}
              stroke={atRisk ? "var(--surface)" : "none"}
              strokeWidth={1.5}
              onMouseEnter={() =>
                setHover({
                  x: project.x(t.lon),
                  y: project.y(t.lat),
                  text: atRisk
                    ? `${t.name} — ${minutes} min until the wave`
                    : `${t.name} · ${t.kind.replace("_", " ")}`,
                })
              }
              onMouseLeave={() => setHover(null)}
            />
          );
        })}

        {stations.map((s) => {
          const status = statusFor(s);
          const isSelected = selected === s.station_id;
          const flip = project.x(s.lon) > W - 95;
          const fill =
            status === "alerting"
              ? "var(--status-critical)"
              : status === "watch"
                ? "var(--status-warning)"
                : status === "explained"
                  ? "var(--series-rain)"
                  : status === "offline"
                    ? "var(--ink-faint)"
                    : "var(--status-good)";
          return (
            <g
              key={s.station_id}
              onClick={() => onSelect(s.station_id)}
              onMouseEnter={() =>
                setHover({
                  x: project.x(s.lon),
                  y: project.y(s.lat),
                  text: `${s.station} — ${STATUS_LABEL[status]} · ${
                    s.rise_m_per_hr?.toFixed(2) ?? "—"
                  } m/hr`,
                })
              }
              onMouseLeave={() => setHover(null)}
              style={{ cursor: "pointer" }}
            >
              {status === "alerting" && (
                <circle cx={project.x(s.lon)} cy={project.y(s.lat)} r={14} fill="none"
                  stroke="var(--status-critical)" strokeWidth={1} opacity={0.45}>
                  <animate attributeName="r" values="8;18" dur="1.8s" repeatCount="indefinite" />
                  <animate attributeName="opacity" values="0.5;0" dur="1.8s" repeatCount="indefinite" />
                </circle>
              )}
              <circle
                cx={project.x(s.lon)}
                cy={project.y(s.lat)}
                r={isSelected ? 8 : 6}
                fill={fill}
                stroke={isSelected ? "var(--ink)" : "var(--surface)"}
                strokeWidth={2}
              />
              {/* Labels flip inward near the right edge — the Bhote Koshi
                  gauges sit there, and a clipped name on the one station the
                  room is looking at is not a small problem. The map carries
                  the short name; the full one is in the tooltip and the list. */}
              <text
                x={project.x(s.lon) + (flip ? -11 : 11)}
                y={project.y(s.lat) + (labelOffset.get(s.station_id) ?? 3.5)}
                textAnchor={flip ? "end" : "start"}
                fontSize={10}
                fontFamily="var(--mono)"
                fill={isSelected ? "var(--ink)" : "var(--ink-soft)"}
              >
                {s.station.split(" / ")[0]}
              </text>
            </g>
          );
        })}

        {hover && (
          <g pointerEvents="none">
            <rect
              x={Math.min(hover.x + 10, W - 8 - hover.text.length * 5.6)}
              y={hover.y - 26}
              width={hover.text.length * 5.6 + 10}
              height={19}
              rx={2}
              fill="var(--surface-hi)"
              stroke="var(--rule-strong)"
            />
            <text
              x={Math.min(hover.x + 15, W - 3 - hover.text.length * 5.6)}
              y={hover.y - 13}
              fontSize={10}
              fontFamily="var(--mono)"
              fill="var(--ink)"
            >
              {hover.text}
            </text>
          </g>
        )}
      </svg>

      <div className="legend" style={{ padding: "0.5rem 0.7rem 0.6rem" }}>
        {(["alerting", "watch", "explained", "normal"] as Status[]).map((status) => (
          <span key={status}>
            <span className={`chip ${status}`}>
              {STATUS_ICON[status]} {STATUS_LABEL[status]}
            </span>
          </span>
        ))}
        <span style={{ color: "var(--status-serious)" }}>● settlement in the path</span>
      </div>
    </div>
  );
}
