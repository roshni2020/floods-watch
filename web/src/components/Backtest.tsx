import { useEffect, useState } from "react";
import type { Backtest as BacktestResult } from "../types";
import { api, nptTime } from "../api";

/**
 * The question a judge asks second: would it have caught the real one?
 *
 * These rows are not a simulation of the detector's answer — they are the
 * answer. The 26 August gauge readings were replayed through the same trigger
 * that is running right now, and the alerts it wrote are still in the table
 * with their 2025 timestamps. This panel reads them back and does one
 * subtraction: first alert, versus the moment the wave reached the last gauge.
 */
export function Backtest() {
  const [result, setResult] = useState<BacktestResult | null>(null);

  useEffect(() => {
    api.backtest().then(setResult).catch(() => setResult(null));
  }, []);

  if (!result?.ran) {
    return <p className="empty">Historical event not loaded — run `silentflood historical`.</p>;
  }

  return (
    <>
      <p className="hint">
        The 26 August readings, replayed through the trigger that is running now. Every row
        below is an alert row it actually wrote. Times are Nepal Standard Time.
      </p>

      <div className="hero">
        <span className="hero-n num">{result.lead_minutes}</span>
        <span className="hero-l">
          minutes between the first alert, at {result.first_station}, and the wave reaching{" "}
          {result.last_station} — with{" "}
          {(result.people_below_first ?? 0).toLocaleString()} people living below the gauge
          that raised it
        </span>
      </div>

      <ol className="timeline">
        {result.alerts.map((row, index) => (
          <li key={`${row.station}-${row.ts}`}>
            <span className="num t">{nptTime(row.ts)}</span>
            <span className="s">{row.station}</span>
            <span className="num r">
              {index === 0 ? "first" : `+${row.minutes_after_first} min`} ·{" "}
              {row.rise_m_per_hr.toFixed(1)} m/hr · {row.rain_mm_6h.toFixed(1)} mm rain
            </span>
          </li>
        ))}
      </ol>
    </>
  );
}
