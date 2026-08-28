import { useEffect, useState } from "react";
import { STATUS_ICON, STATUS_LABEL } from "../api";
import type { Alert, DetectorConfig, Downstream, StationRate, Status } from "../types";

export function AlertStack({
  alerts,
  selected,
  onSelect,
}: {
  alerts: Alert[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  if (alerts.length === 0) {
    return <p className="empty">No station is rising without rain to explain it.</p>;
  }
  return (
    <div className="alert-list">
      {alerts.map((alert) => (
        <button
          key={alert.alert_id}
          className={`alert-card${selected === alert.alert_id ? " selected" : ""}`}
          onClick={() => onSelect(alert.alert_id)}
        >
          <div className="top">
            <span className="name">{alert.station}</span>
            <span className="chip alerting">
              {STATUS_ICON.alerting} {alert.age_minutes} min ago
            </span>
          </div>
          <div className="facts">
            <span>
              rise <b>{alert.rise_m_per_hr.toFixed(2)}</b> m/hr
            </span>
            <span>
              rain <b>{alert.rain_mm_6h.toFixed(1)}</b> mm/6h
            </span>
            <span>
              level <b>{alert.level_m.toFixed(2)}</b> m
            </span>
          </div>
        </button>
      ))}
    </div>
  );
}

export function StationList({
  stations,
  statusFor,
  selected,
  onSelect,
}: {
  stations: StationRate[];
  statusFor: (station: StationRate) => Status;
  selected: number | null;
  onSelect: (id: number) => void;
}) {
  return (
    <div>
      {stations.map((station) => {
        const status = statusFor(station);
        return (
          <button
            key={station.station_id}
            className={`station-row${selected === station.station_id ? " selected" : ""}`}
            onClick={() => onSelect(station.station_id)}
          >
            <span className="nm">{station.station}</span>
            <span className={`chip ${status}`}>
              {STATUS_ICON[status]} {STATUS_LABEL[status]}
            </span>
            <span className="sub">
              {station.river} · {station.level_m?.toFixed(2) ?? "—"} m ·{" "}
              {station.rise_m_per_hr?.toFixed(2) ?? "—"} m/hr ·{" "}
              {station.rain_mm_6h?.toFixed(1) ?? "0.0"} mm rain
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * The rule, editable.
 *
 * It is here rather than in a settings page because the most convincing thing
 * this project can do in front of a sceptic is let them move the threshold and
 * watch the alerts change. The values live in a Postgres table that every view
 * reads, so an edit here re-decides the whole screen.
 */
export function RulePanel({
  config,
  onChange,
}: {
  config: DetectorConfig | null;
  onChange: (patch: Partial<DetectorConfig>) => void;
}) {
  const [draft, setDraft] = useState<DetectorConfig | null>(config);
  useEffect(() => setDraft(config), [config]);

  if (!draft) return <p className="empty">Rule unavailable.</p>;

  const field = (
    key: keyof DetectorConfig,
    label: string,
    step: number,
  ) => (
    <>
      <label htmlFor={key}>{label}</label>
      <input
        id={key}
        type="number"
        step={step}
        value={draft[key]}
        onChange={(event) => setDraft({ ...draft, [key]: Number(event.target.value) })}
        onBlur={() => {
          if (draft[key] !== config?.[key]) onChange({ [key]: draft[key] });
        }}
      />
    </>
  );

  return (
    <div className="rule-grid">
      {field("rise_threshold_m_per_hr", "Rise threshold (m/hr)", 0.1)}
      {field("dry_rain_mm_6h", "Dry ceiling (mm / 6 h)", 0.5)}
      {field("lookback_minutes", "Lookback (min)", 5)}
      {field("wave_speed_kmh", "Wave speed (km/h)", 1)}
    </div>
  );
}

export function DownstreamTable({ rows }: { rows: Downstream[] }) {
  if (rows.length === 0) {
    return <p className="empty">Nothing downstream of an alerting gauge.</p>;
  }

  const longest = Math.max(...rows.map((r) => Math.max(r.minutes_remaining, 1)));

  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Settlement</th>
            <th>Type</th>
            <th>Below gauge</th>
            <th>People</th>
            <th>Time left</th>
            <th style={{ width: "26%" }}>Warning window</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const passed = row.minutes_remaining <= 0;
            const imminent = !passed && row.minutes_remaining <= 20;
            return (
              <tr
                key={`${row.alert_id}-${row.settlement_id}`}
                className={passed ? "passed" : imminent ? "imminent" : undefined}
              >
                <td>{row.settlement}</td>
                <td style={{ color: "var(--ink-faint)" }}>{row.kind.replace("_", " ")}</td>
                <td className="n">{row.km_below_gauge.toFixed(1)} km</td>
                <td className="n">{row.population > 0 ? row.population.toLocaleString() : "—"}</td>
                <td className="n">
                  {passed ? "wave passed" : `${row.minutes_remaining} min`}
                </td>
                <td>
                  <span
                    className="bar"
                    style={{
                      width: `${Math.max((Math.max(row.minutes_remaining, 0) / longest) * 100, 2)}%`,
                      background: imminent
                        ? "var(--status-critical)"
                        : passed
                          ? "var(--ink-faint)"
                          : "var(--status-serious)",
                    }}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
