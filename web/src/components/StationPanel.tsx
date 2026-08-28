import { useEffect, useState } from "react";
import { api } from "../api";
import type { DetectorConfig, Explanation, StationSeries } from "../types";
import { SharedTimeCharts } from "./Charts";

/**
 * One station, in evidence order: what the river did, how fast, and what fell
 * out of the sky while it happened.
 *
 * The third panel is the one that matters. On a rain-triggered flood it is
 * full; on 26 August it is empty, and the emptiness is the finding.
 */
export function StationPanel({
  stationId,
  rule,
  alertId,
  refreshKey,
}: {
  stationId: number | null;
  rule: DetectorConfig | null;
  alertId: string | null;
  refreshKey: number;
}) {
  const [data, setData] = useState<StationSeries | null>(null);
  const [explanation, setExplanation] = useState<Explanation | null>(null);

  useEffect(() => {
    if (stationId === null) return;
    let live = true;
    api
      .series(stationId, 3)
      .then((result) => live && setData(result))
      .catch(() => live && setData(null));
    return () => {
      live = false;
    };
  }, [stationId, refreshKey]);

  useEffect(() => {
    if (!alertId) return setExplanation(null);
    let live = true;
    api
      .explain(alertId)
      .then((result) => live && setExplanation(result))
      .catch(() => live && setExplanation(null));
    return () => {
      live = false;
    };
  }, [alertId, refreshKey]);

  if (stationId === null || !data) {
    return <p className="empty">Pick a gauge on the map to see what it is measuring.</p>;
  }

  const level = data.series.map((p) => ({ t: Date.parse(p.bucket), v: p.level_m }));
  const rate = data.series
    .filter((p) => p.rise_m_per_hr !== null)
    .map((p) => ({ t: Date.parse(p.bucket), v: p.rise_m_per_hr as number }));
  const rain = data.rain.map((p) => ({ t: Date.parse(p.ts), v: p.precip_mm }));

  const times = [...level, ...rain].map((p) => p.t);
  const domain: [number, number] =
    times.length > 0 ? [Math.min(...times), Math.max(...times)] : [0, 1];

  const rain6h = data.rain.reduce((sum, p) => sum + p.precip_mm, 0);

  return (
    <>
      <div>
        <h3 style={{ marginBottom: 2 }}>{data.station.station}</h3>
        <p className="hint">
          {data.station.river} · {data.station.km_downstream.toFixed(0)} km downstream · last
          3 hours
        </p>
      </div>

      <SharedTimeCharts
        domain={domain}
        panels={[
          {
            title: "River level",
            unit: "m",
            points: level,
            color: "var(--series-level)",
            kind: "line",
            height: 96,
          },
          {
            title: "Rate of rise",
            unit: "m/hr",
            points: rate,
            color: "var(--series-level)",
            kind: "line",
            height: 88,
            includeZero: true,
            threshold: rule
              ? { value: rule.rise_threshold_m_per_hr, label: "alert threshold" }
              : undefined,
          },
          {
            // An empty rainfall panel is a finding, not a loading state, so it
            // says which one it is. On 26 August this is the whole argument.
            title:
              rain6h < 0.05
                ? "Rainfall — none recorded"
                : `Rainfall — ${rain6h.toFixed(1)} mm over the window`,
            unit: "mm",
            points: rain,
            color: "var(--series-rain)",
            kind: "bar",
            height: 76,
            includeZero: true,
          },
        ]}
      />

      {explanation && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem" }}>
          <span className="eyebrow">Why this fired</span>
          <ol className="reasoning">
            {explanation.reasoning.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
          <p className="hint">
            <b style={{ color: "var(--ink)" }}>
              {explanation.people_at_risk.toLocaleString()} people
            </b>{" "}
            live in the {explanation.downstream.length} settlements below this gauge.
          </p>
        </div>
      )}
    </>
  );
}
