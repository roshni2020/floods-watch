import { useMemo, useState } from "react";
import { nptTime } from "../api";

/**
 * Three small multiples on one shared time axis.
 *
 * They are three charts and not one because level (metres), rate of rise
 * (metres per hour) and rainfall (millimetres) are three different scales.
 * Stacking a second y-axis on the same frame would make the crossing point of
 * two lines look meaningful when it means nothing at all — and the entire
 * argument here is a comparison between two of those lines, so it has to be an
 * honest one. Shared x, separate y, one hover.
 */

const W = 520;
const PAD_L = 34;
const PAD_R = 8;
const PAD_T = 8;

export interface Point {
  t: number;
  v: number;
}

interface PanelSpec {
  title: string;
  unit: string;
  points: Point[];
  color: string;
  kind: "line" | "bar";
  height: number;
  /** A reference rule drawn across the panel — the detector's own threshold. */
  threshold?: { value: number; label: string };
  /** Forces the y-domain to include zero; right for rain and for rates. */
  includeZero?: boolean;
}

function niceDomain(values: number[], includeZero: boolean): [number, number] {
  const present = values.filter((v) => Number.isFinite(v));
  if (present.length === 0) return [0, 1];
  let lo = Math.min(...present);
  let hi = Math.max(...present);
  if (includeZero) {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }
  if (hi - lo < 1e-6) {
    hi += 0.5;
    lo -= 0.5;
  }
  const pad = (hi - lo) * 0.12;
  return [lo - pad, hi + pad];
}

function format(value: number, unit: string): string {
  const digits = Math.abs(value) >= 100 ? 0 : Math.abs(value) >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${unit}`;
}

export function SharedTimeCharts({
  panels,
  domain,
}: {
  panels: PanelSpec[];
  domain: [number, number];
}) {
  const [hoverT, setHoverT] = useState<number | null>(null);
  const [t0, t1] = domain;
  const span = Math.max(t1 - t0, 1);
  const xOf = (t: number) => PAD_L + ((t - t0) / span) * (W - PAD_L - PAD_R);

  const ticks = useMemo(() => {
    const count = 4;
    return Array.from({ length: count + 1 }, (_, i) => t0 + (span * i) / count);
  }, [t0, span]);

  const onMove = (event: React.MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - box.left) / box.width;
    const x = PAD_L + ratio * (W - PAD_L - PAD_R);
    if (x < PAD_L || x > W - PAD_R) return setHoverT(null);
    setHoverT(t0 + ((x - PAD_L) / (W - PAD_L - PAD_R)) * span);
  };

  return (
    <div
      className="chart"
      onMouseMove={onMove}
      onMouseLeave={() => setHoverT(null)}
      style={{ position: "relative" }}
    >
      {panels.map((panel, index) => (
        <Panel
          key={panel.title}
          spec={panel}
          xOf={xOf}
          hoverT={hoverT}
          showAxis={index === panels.length - 1}
          ticks={ticks}
        />
      ))}
    </div>
  );
}

function Panel({
  spec,
  xOf,
  hoverT,
  showAxis,
  ticks,
}: {
  spec: PanelSpec;
  xOf: (t: number) => number;
  hoverT: number | null;
  showAxis: boolean;
  ticks: number[];
}) {
  const { points, height, color, kind, threshold, unit, title } = spec;
  const axisH = showAxis ? 14 : 0;
  const plotH = height - PAD_T - axisH;

  const domainValues = points.map((p) => p.v);
  if (threshold) domainValues.push(threshold.value);
  const [lo, hi] = niceDomain(domainValues, spec.includeZero ?? kind === "bar");
  const yOf = (v: number) => PAD_T + plotH - ((v - lo) / (hi - lo)) * plotH;

  const path = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${xOf(p.t).toFixed(2)},${yOf(p.v).toFixed(2)}`)
    .join(" ");

  // The reading nearest the cursor, for the tooltip and the highlighted dot.
  const nearest = useMemo(() => {
    if (hoverT === null || points.length === 0) return null;
    return points.reduce((best, p) =>
      Math.abs(p.t - hoverT) < Math.abs(best.t - hoverT) ? p : best,
    );
  }, [hoverT, points]);

  const latest = points.at(-1);

  return (
    <div style={{ marginBottom: showAxis ? 0 : 6 }}>
      <div className="chart-title">
        <span className="t">{title}</span>
        <span className="v">
          {latest ? format(latest.v, unit) : "—"}
          {nearest && nearest !== latest ? ` · cursor ${format(nearest.v, unit)}` : ""}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={title}>
        <g className="axis">
          {[lo, hi].map((v) => (
            <text key={v} x={PAD_L - 5} y={yOf(v) + 3} textAnchor="end">
              {v.toFixed(Math.abs(hi - lo) < 4 ? 1 : 0)}
            </text>
          ))}
          <line x1={PAD_L} y1={PAD_T + plotH} x2={W - PAD_R} y2={PAD_T + plotH} />
        </g>

        {threshold && threshold.value >= lo && threshold.value <= hi && (
          <g>
            <line
              x1={PAD_L}
              y1={yOf(threshold.value)}
              x2={W - PAD_R}
              y2={yOf(threshold.value)}
              stroke="var(--status-critical)"
              strokeWidth={1}
              strokeDasharray="4 3"
            />
            <text
              x={W - PAD_R}
              y={yOf(threshold.value) - 4}
              textAnchor="end"
              fontSize={9}
              fontFamily="var(--mono)"
              fill="var(--status-critical)"
            >
              {threshold.label}
            </text>
          </g>
        )}

        {kind === "line" ? (
          <path d={path} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
        ) : (
          points.map((p) => {
            const y = yOf(Math.max(p.v, 0));
            const base = yOf(0);
            const h = Math.max(base - y, p.v > 0 ? 1.5 : 0);
            return (
              <rect
                key={p.t}
                x={xOf(p.t) - 1.6}
                y={y}
                width={3.2}
                height={h}
                rx={1.4}
                fill={color}
              />
            );
          })
        )}

        {nearest && (
          <g>
            <line
              x1={xOf(nearest.t)}
              y1={PAD_T}
              x2={xOf(nearest.t)}
              y2={PAD_T + plotH}
              stroke="var(--ink-faint)"
              strokeWidth={1}
            />
            <circle
              cx={xOf(nearest.t)}
              cy={yOf(nearest.v)}
              r={4}
              fill={color}
              stroke="var(--surface)"
              strokeWidth={2}
            />
          </g>
        )}

        {showAxis && (
          <g className="axis">
            {ticks.map((t, i) => (
              <text
                key={t}
                x={xOf(t)}
                y={height - 3}
                textAnchor={i === 0 ? "start" : i === ticks.length - 1 ? "end" : "middle"}
              >
                {nptTime(t)}
              </text>
            ))}
          </g>
        )}
      </svg>
    </div>
  );
}
