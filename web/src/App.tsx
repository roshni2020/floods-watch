import { useCallback, useEffect, useMemo, useState } from "react";
import { api, nptTime, statusOf } from "./api";
import { Analytics } from "./components/Analytics";
import { Ask } from "./components/Ask";
import { Backtest } from "./components/Backtest";
import { LiveMap } from "./components/LiveMap";
import { NetworkMap } from "./components/NetworkMap";
import { NewsChannels } from "./components/NewsChannels";
import { Public } from "./components/Public";
import { AlertStack, DownstreamTable, RulePanel, StationList } from "./components/Panels";
import { StationPanel } from "./components/StationPanel";
import type {
  Alert,
  DetectorConfig,
  Downstream,
  Health,
  RiverGeometry,
  Settlement,
  StationRate,
} from "./types";

const POLL_MS = 5000;

export default function App() {
  const [stations, setStations] = useState<StationRate[]>([]);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [rivers, setRivers] = useState<RiverGeometry[]>([]);
  // Real map tiles need a network. If they do not arrive we fall back to the
  // offline SVG rather than showing a grey rectangle — a flood dashboard that
  // goes blank on bad wifi is not one anybody can rely on.
  const [tilesFailed, setTilesFailed] = useState(false);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [downstream, setDownstream] = useState<Downstream[]>([]);
  const [config, setConfig] = useState<DetectorConfig | null>(null);
  const [health, setHealth] = useState<Health | null>(null);

  const [selectedStation, setSelectedStation] = useState<number | null>(null);
  const [selectedAlert, setSelectedAlert] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Five tabs: is a flood happening, is the rule any good, let me ask a question,
  // live news channels, and public view. Only the first is a war room.
  const [tab, setTab] = useState<"war" | "public" | "analytics" | "ask" | "news">("war");
  const [tick, setTick] = useState(0);
  const [now, setNow] = useState(() => new Date());
  // Dark is right for a room with the lights down; a projector in a bright hall
  // is the other half of where this gets shown. Whichever an operator picks,
  // the screen should not argue with them again tomorrow.
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    try {
      const saved = localStorage.getItem("silentflood.theme");
      if (saved === "light" || saved === "dark") return saved;
    } catch {
      // Private windows and locked-down browsers throw on access, not on read.
    }
    return "dark";
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("silentflood.theme", theme);
    } catch {
      // A theme that cannot be remembered is not a reason to fail a render.
    }
  }, [theme]);

  const refresh = useCallback(async () => {
    try {
      const [s, a, d, h] = await Promise.all([
        api.stations(),
        api.alerts(),
        api.downstream(),
        api.health(),
      ]);
      setStations(s);
      setAlerts(a);
      setDownstream(d);
      setHealth(h);
      setTick((value) => value + 1);
    } catch {
      setHealth({ connected: false, error: "API unreachable" });
    }
  }, []);

  useEffect(() => {
    api.settlements().then(setSettlements).catch(() => setSettlements([]));
    api.rivers().then(setRivers).catch(() => setRivers([]));
    api.config().then(setConfig).catch(() => setConfig(null));
    refresh();
    const poll = setInterval(refresh, POLL_MS);
    const clock = setInterval(() => setNow(new Date()), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [refresh]);

  // One alert per station — a surge escalates as it climbs, and the second
  // alert from the same gauge is the same emergency, not a new one.
  const latestAlerts = useMemo(() => {
    const seen = new Set<number>();
    return alerts.filter((alert) => {
      if (seen.has(alert.station_id)) return false;
      seen.add(alert.station_id);
      return true;
    });
  }, [alerts]);

  const alertingIds = useMemo(
    () => new Set(latestAlerts.map((alert) => alert.station_id)),
    [latestAlerts],
  );

  const statusFor = useCallback(
    (station: StationRate) => statusOf(station, config, alertingIds),
    [config, alertingIds],
  );

  // Keep the detail panel pointed at the emergency unless a person has chosen
  // otherwise. On a quiet screen nobody clicks; on a loud one nobody should
  // have to.
  useEffect(() => {
    if (latestAlerts.length > 0 && selectedAlert === null) {
      setSelectedAlert(latestAlerts[0].alert_id);
      setSelectedStation(latestAlerts[0].station_id);
    }
  }, [latestAlerts, selectedAlert]);

  const alertsBySettlement = useMemo(() => {
    const best = new Map<number, Downstream>();
    for (const row of downstream) {
      const previous = best.get(row.settlement_id);
      if (!previous || row.minutes_remaining < previous.minutes_remaining) {
        best.set(row.settlement_id, row);
      }
    }
    return [...best.values()].sort((a, b) => a.minutes_remaining - b.minutes_remaining);
  }, [downstream]);

  const stillWarnable = alertsBySettlement.filter((row) => row.minutes_remaining > 0);
  const peopleAhead = stillWarnable.reduce((sum, row) => sum + row.population, 0);
  const nextUp = stillWarnable[0];

  const noteTileFailure = useCallback(() => setTilesFailed(true), []);

  const selectStation = useCallback(
    (id: number) => {
      setSelectedStation(id);
      const alert = alerts.find((a) => a.station_id === id);
      setSelectedAlert(alert ? alert.alert_id : null);
    },
    [alerts],
  );

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
      setSelectedAlert(null);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  // One count, from the alerts table, shared by the banner, the cards and the
  // map dots. Deriving it twice is how a war room ends up arguing with itself.
  const critical = latestAlerts.length > 0;

  return (
    <div className="app">
      <header className="masthead">
        <h1>Silent Flood</h1>
        <span className="tagline">
          Detects a flood by how fast the river is rising, not by whether it is raining
        </span>
        <nav className="tabs" aria-label="Views">
          {([
            ["war", "War room"],
            ["public", "Public"],
            ["analytics", "Analytics"],
            ["ask", "Ask"],
            ["news", "Live News"],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              className={`tab${tab === key ? " on" : ""}`}
              aria-current={tab === key ? "page" : undefined}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </nav>
        <span className="spacer" />
        <span className="clock num">{nptTime(now, true)} NPT</span>
        <span className={`conn${health?.connected ? "" : " down"}`}>
          <span className="dot" />
          {health?.connected
            ? `${(health.readings ?? 0).toLocaleString()} readings`
            : "database unreachable"}
        </span>
        <button className="btn primary" disabled={busy} onClick={() => run(api.replay)}>
          Replay 26 August
        </button>
        <button className="btn" disabled={busy} onClick={() => run(api.clearAlerts)}>
          Reset
        </button>
        <button
          className="btn"
          aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
        >
          {theme === "dark" ? "☀" : "☾"}
        </button>
      </header>

      {tab === "war" && (
      <div className={`verdict ${critical ? "critical" : "calm"}`}>
        <span className="mark">{critical ? "▲" : "●"}</span>
        {critical ? (
          <>
            <h2>
              {latestAlerts.length} gauge{latestAlerts.length > 1 ? "s" : ""} rising with no
              rain to explain it
            </h2>
            <p>
              {nextUp
                ? `${nextUp.settlement} has ${nextUp.minutes_remaining} minute${nextUp.minutes_remaining === 1 ? "" : "s"}. ${peopleAhead.toLocaleString()} people are still ahead of the wave.`
                : "The wave has passed every settlement below the alerting gauges."}
            </p>
          </>
        ) : (
          <>
            <h2>No silent flood in progress</h2>
            <p>
              {stations.length} gauges reporting. A rise without rain raises an alert on its
              own — nothing here is waiting on a person to notice.
            </p>
          </>
        )}
      </div>
      )}

      {tab === "public" && <Public />}
      {tab === "analytics" && <Analytics rule={config} />}
      {tab === "ask" && <Ask />}
      {tab === "news" && <NewsChannels />}

      {tab === "war" && (
      <div className="grid">
        <div className="col">
          <section className="panel">
            <header>
              <h3>Active alerts</h3>
              <span className="eyebrow">last 6 hours</span>
            </header>
            <AlertStack
              alerts={latestAlerts}
              selected={selectedAlert}
              onSelect={(id) => {
                setSelectedAlert(id);
                const alert = alerts.find((a) => a.alert_id === id);
                if (alert) setSelectedStation(alert.station_id);
              }}
            />
          </section>

          <section className="panel">
            <header>
              <h3>The rule</h3>
              <span className="eyebrow">live</span>
            </header>
            <p className="hint">
              Stored in Postgres and read by every view. Change a number and the whole
              screen re-decides.
            </p>
            <RulePanel
              config={config}
              onChange={(patch) => api.setConfig(patch).then(setConfig).then(refresh)}
            />
          </section>

          <section className="panel">
            <header>
              <h3>All gauges</h3>
              <span className="eyebrow">{stations.length} reporting</span>
            </header>
            <div className="scroll-cap">
              <StationList
                stations={stations}
                statusFor={statusFor}
                selected={selectedStation}
                onSelect={selectStation}
              />
            </div>
          </section>
        </div>

        <div className="col">
          <section className="panel">
            <header>
              <h3>Gauge network</h3>
              <span className="eyebrow">
                {tilesFailed ? "offline · schematic" : "OpenStreetMap · live"}
              </span>
            </header>
            {tilesFailed ? (
              <NetworkMap
                stations={stations}
                settlements={settlements}
                downstream={downstream}
                statusFor={statusFor}
                selected={selectedStation}
                onSelect={selectStation}
              />
            ) : (
              <LiveMap
                stations={stations}
                settlements={settlements}
                rivers={rivers}
                downstream={downstream}
                statusFor={statusFor}
                selected={selectedStation}
                onSelect={selectStation}
                onTileFailure={noteTileFailure}
              />
            )}
          </section>

          <section className="panel">
            <header>
              <h3>Who is in the water&rsquo;s path</h3>
              <span className="eyebrow">
                wave speed {config?.wave_speed_kmh ?? 12} km/h · nearest first
              </span>
            </header>
            <DownstreamTable rows={alertsBySettlement} />
          </section>
        </div>

        <div className="col">
          <section className="panel">
            <StationPanel
              stationId={selectedStation}
              rule={config}
              alertId={selectedAlert}
              refreshKey={tick}
            />
          </section>

          <section className="panel">
            <header>
              <h3>Would it have caught the real one?</h3>
              <span className="eyebrow">backtest</span>
            </header>
            <Backtest />
          </section>
        </div>
      </div>
      )}
    </div>
  );
}
