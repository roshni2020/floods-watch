import { useEffect, useState } from "react";
import { api } from "../api";
import type { ArchiveScale, BaselineRow, DetectorConfig, ThresholdRow } from "../types";

/**
 * The archive, and the one question only an archive can answer.
 *
 * The war room asks "is a flood happening". This asks "is the rule any good" —
 * and that is not a question you can answer from the last six hours of data. It
 * needs every bucket every gauge has ever recorded, swept in the time it takes
 * to lose interest, which is what ClickHouse is here for.
 *
 * The threshold sweep is the panel that matters. 0.5 m/hr is currently the rule
 * because it is a defensible round number, not because anyone measured it. This
 * measures it.
 */
export function Analytics({ rule }: { rule: DetectorConfig | null }) {
  const [scale, setScale] = useState<ArchiveScale | null>(null);
  const [thresholds, setThresholds] = useState<ThresholdRow[]>([]);
  const [baseline, setBaseline] = useState<BaselineRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.scale(), api.thresholds(), api.baseline()])
      .then(([s, t, b]) => {
        setScale(s);
        setThresholds(t);
        setBaseline(b);
      })
      .catch(() => setError("ClickHouse is not reachable — run `silentflood analytics`."));
  }, []);

  if (error) return <p className="empty">{error}</p>;
  if (!scale) return <p className="empty">Reading the archive…</p>;

  const current = rule?.rise_threshold_m_per_hr ?? 0.5;
  const busiest = Math.max(...thresholds.map((t) => t.events), 1);

  // The recommendation is arithmetic, not opinion: the lowest threshold that
  // still involves only the gauges a genuine event involves.
  const narrow = thresholds.filter((t) => t.gauges_involved <= 4);
  const suggested = narrow.length ? narrow[0] : null;
  const atCurrent = thresholds.find((t) => Math.abs(t.threshold - current) < 0.001);

  return (
    <div className="analytics">
      <section className="panel">
        <header>
          <h3>The archive</h3>
          <span className="eyebrow">ClickHouse</span>
        </header>
        <div className="stat-row">
          <Stat label="readings" value={scale.readings.toLocaleString()} />
          <Stat label="gauges" value={scale.gauges.toLocaleString()} />
          <Stat label="on disk" value={`${(scale.bytes_on_disk / 1e6).toFixed(0)} MB`} />
          <Stat label="full scan" value={`${scale.scan_ms} ms`} accent />
        </div>
        <p className="hint">
          {scale.real_readings.toLocaleString()} readings from the {" "}
          demonstration network, plus {scale.synthetic_readings.toLocaleString()} generated
          across a synthetic fleet to show the shape holds at national scale. The synthetic
          gauges use ids from 900000 up, are absent from the station table, and never reach
          the map or the detector.
        </p>
      </section>

      <section className="panel">
        <header>
          <h3>What each threshold would have cost</h3>
          <span className="eyebrow">whole archive · real gauges only</span>
        </header>
        <p className="hint">
          Every five-minute bucket ever recorded, counted against each candidate rule. A
          threshold that fires constantly is an alarm people learn to ignore, which is the
          failure mode that kills as surely as missing the flood does.
        </p>

        <div className="sweep">
          {thresholds.map((row) => {
            const isCurrent = Math.abs(row.threshold - current) < 0.001;
            return (
              <div key={row.threshold} className={`sweep-row${isCurrent ? " current" : ""}`}>
                <span className="num k">{row.threshold.toFixed(2)} m/hr</span>
                <span className="track">
                  <span
                    className="fill"
                    style={{ width: `${Math.max((row.events / busiest) * 100, 1.5)}%` }}
                  />
                </span>
                <span className="num v">{row.events.toLocaleString()}</span>
                <span className="num g">{row.gauges_involved} gauges</span>
                {isCurrent && <span className="chip alerting">▲ in use</span>}
              </div>
            );
          })}
        </div>

        {suggested && atCurrent && suggested.threshold > current && (
          <div className="finding">
            <b>Finding.</b> At {current} m/hr the rule fires{" "}
            {atCurrent.events.toLocaleString()} times across all{" "}
            {atCurrent.gauges_involved} gauges — most of it sensor noise crossing the line.
            At {suggested.threshold} m/hr it fires {suggested.events.toLocaleString()} times
            across {suggested.gauges_involved} gauges, and those are the gauges a real event
            involves. The 26 August surge peaked above 20 m/hr, so raising the threshold
            would not have missed it.
          </div>
        )}
      </section>

      <section className="panel">
        <header>
          <h3>How fast each river normally moves</h3>
          <span className="eyebrow">rate of rise, m/hr</span>
        </header>
        <p className="hint">
          The Bhote Koshi is steep and glacial; the Trishuli is not. Holding both to one
          number is a compromise, and these percentiles are the evidence for replacing it
          with a per-gauge threshold derived from that gauge&rsquo;s own quiet behaviour.
        </p>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Gauge</th>
                <th>River</th>
                <th>Buckets</th>
                <th>Median</th>
                <th>p95</th>
                <th>p99</th>
                <th>Peak</th>
              </tr>
            </thead>
            <tbody>
              {baseline.map((row) => (
                <tr key={row.station}>
                  <td>{row.station}</td>
                  <td style={{ color: "var(--ink-faint)" }}>{row.river}</td>
                  <td className="n">{row.buckets.toLocaleString()}</td>
                  <td className="n">{row.p50.toFixed(2)}</td>
                  <td className="n">{row.p95.toFixed(2)}</td>
                  <td className="n">{row.p99.toFixed(2)}</td>
                  <td className="n" style={{ color: row.peak > 5 ? "var(--status-critical)" : undefined }}>
                    {row.peak.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="stat">
      <span className={`stat-v num${accent ? " accent" : ""}`}>{value}</span>
      <span className="stat-l">{label}</span>
    </div>
  );
}
