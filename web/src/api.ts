import type {
  Alert,
  ArchiveScale,
  Backtest,
  BaselineRow,
  Blindspot,
  DetectorConfig,
  Downstream,
  Explanation,
  Health,
  Helpline,
  NewsItem,
  PublicView,
  Settlement,
  StationRate,
  RiverGeometry,
  StationSeries,
  Status,
  ThresholdRow,
} from "./types";

const BASE = import.meta.env.VITE_API_BASE ?? "";

async function get<T>(path: string): Promise<T> {
  const response = await fetch(`${BASE}${path}`);
  if (!response.ok) throw new Error(`${path} → ${response.status}`);
  return response.json() as Promise<T>;
}

async function send<T>(path: string, method: string, body?: unknown): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`${path} → ${response.status}`);
  return response.json() as Promise<T>;
}

export const api = {
  health: () => get<Health>("/api/health"),
  stations: () => get<StationRate[]>("/api/stations"),
  settlements: () => get<Settlement[]>("/api/settlements"),
  alerts: () => get<Alert[]>("/api/alerts"),
  downstream: () => get<Downstream[]>("/api/downstream"),
  series: (id: number, hours = 3) =>
    get<StationSeries>(`/api/stations/${id}/series?hours=${hours}`),
  explain: (alertId: string) => get<Explanation>(`/api/alerts/${alertId}/explain`),
  backtest: () => get<Backtest>("/api/backtest"),
  rivers: () => get<RiverGeometry[]>("/api/rivers"),
  blindspot: () => get<Blindspot>("/api/blindspot"),
  public: () => get<PublicView>("/api/public"),
  news: (days = 7, limit = 20) => get<NewsItem[]>(`/api/news?days=${days}&limit=${limit}`),
  helplines: () => get<Helpline[]>("/api/helplines"),
  scale: () => get<ArchiveScale>("/api/analytics/scale"),
  thresholds: () => get<ThresholdRow[]>("/api/analytics/thresholds"),
  baseline: () => get<BaselineRow[]>("/api/analytics/baseline"),
  config: () => get<DetectorConfig>("/api/config"),
  setConfig: (patch: Partial<DetectorConfig>) =>
    send<DetectorConfig>("/api/config", "PATCH", patch),
  replay: () => send<{ readings_inserted: number; alerts_raised: number }>(
    "/api/replay",
    "POST",
  ),
  clearAlerts: () => send<{ deleted: number }>("/api/alerts/clear", "POST"),
};

/**
 * A station's state, in the order a person would triage it.
 *
 * `alerting` comes from the alerts table and nowhere else. The whole claim of
 * this project is that the database decides when a flood is happening, so the
 * frontend re-evaluating the threshold on its own would quietly make that
 * false — and would drift from the alert list sitting beside it the moment a
 * cooldown or a reset put the two out of step.
 *
 * `explained` is the case everything turns on: the river is climbing fast, and
 * the rain gauge next to it accounts for why. A rainfall-triggered system
 * cannot tell that state apart from a silent flood. This one can, and it is
 * drawn differently so the difference is visible rather than argued.
 */
export function statusOf(
  station: StationRate,
  rule: DetectorConfig | null,
  alerting: Set<number>,
): Status {
  if (alerting.has(station.station_id)) return "alerting";
  if (station.level_m === null || station.rise_m_per_hr === null) return "offline";

  const threshold = rule?.rise_threshold_m_per_hr ?? 0.5;
  const dryCeiling = rule?.dry_rain_mm_6h ?? 2.0;
  const rain = station.rain_mm_6h ?? 0;

  if (station.rise_m_per_hr >= threshold) {
    return rain >= dryCeiling ? "explained" : "watch";
  }
  // Climbing at more than half the threshold is not an alert, but it is the
  // thing you want to already be watching when it becomes one.
  if (station.rise_m_per_hr >= threshold / 2) return "watch";
  return "normal";
}

/**
 * Nepal Standard Time, everywhere an absolute time is shown.
 *
 * The rivers, the settlements and the officer reading this screen are all in
 * one timezone, and it is not the one the browser happens to be in. Showing
 * 26 August's first alert as "02:44" because a laptop is in another hemisphere
 * makes the most important number on the page unreadable.
 */
export const NPT = "Asia/Kathmandu";

export function nptTime(value: string | number | Date, withSeconds = false): string {
  return new Date(value).toLocaleTimeString([], {
    timeZone: NPT,
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
    hour12: false,
  });
}

export const STATUS_LABEL: Record<Status, string> = {
  alerting: "Silent rise",
  watch: "Rising",
  explained: "Rain-explained",
  normal: "Steady",
  offline: "No data",
};

/** Icons, so status never rides on colour alone. */
export const STATUS_ICON: Record<Status, string> = {
  alerting: "▲",
  watch: "◆",
  explained: "☂",
  normal: "●",
  offline: "○",
};
