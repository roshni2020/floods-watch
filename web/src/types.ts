export type Status = "alerting" | "watch" | "explained" | "normal" | "offline";

export interface StationRate {
  station_id: number;
  station: string;
  river: string;
  basin: string;
  lat: number;
  lon: number;
  km_downstream: number;
  bucket: string | null;
  level_m: number | null;
  rise_m_per_hr: number | null;
  rain_mm_6h: number | null;
  n_readings: number | null;
  staleness_minutes: number | null;
  silent: boolean | null;
}

export interface Alert {
  alert_id: string;
  ts: string;
  station_id: number;
  station: string;
  river: string;
  lat: number;
  lon: number;
  rise_m_per_hr: number;
  level_m: number;
  rain_mm_6h: number;
  note: string;
  age_minutes: number;
}

export interface Downstream {
  alert_id: string;
  alert_ts: string;
  station: string;
  river: string;
  settlement_id: number;
  settlement: string;
  kind: "village" | "school" | "health_post" | "bridge";
  lat: number;
  lon: number;
  population: number;
  km_below_gauge: number;
  eta_minutes: number;
  minutes_remaining: number;
}

export interface Settlement {
  settlement_id: number;
  name: string;
  lat: number;
  lon: number;
  kind: Downstream["kind"];
  river: string;
  km_downstream: number;
  population: number;
}

export interface DetectorConfig {
  rise_threshold_m_per_hr: number;
  dry_rain_mm_6h: number;
  lookback_minutes: number;
  cooldown_minutes: number;
  wave_speed_kmh: number;
}

export interface Health {
  connected: boolean;
  error?: string;
  stations?: number;
  settlements?: number;
  readings?: number;
  buckets?: number;
  rainfall?: number;
  quakes?: number;
  alerts?: number;
  latest_reading?: string | null;
  detector?: DetectorConfig;
}

export interface SeriesPoint {
  bucket: string;
  level_m: number;
  rise_m_per_hr: number | null;
}

export interface RainPoint {
  ts: string;
  precip_mm: number;
}

export interface StationSeries {
  station: StationRate;
  series: SeriesPoint[];
  rain: RainPoint[];
}

export interface Explanation {
  alert: Alert;
  rule: DetectorConfig;
  evidence: { bucket: string; level_m: number }[];
  downstream: Downstream[];
  people_at_risk: number;
  reasoning: string[];
}

export interface BacktestAlert {
  ts: string;
  station: string;
  km_downstream: number;
  rise_m_per_hr: number;
  rain_mm_6h: number;
  people_below: number;
  minutes_after_first: number;
}

export interface Backtest {
  ran: boolean;
  event?: string;
  alerts: BacktestAlert[];
  first_alert?: string;
  first_station?: string;
  last_station?: string;
  lead_minutes?: number;
  people_below_first?: number;
}

export interface ArchiveScale {
  readings: number;
  gauges: number;
  real_readings: number;
  synthetic_readings: number;
  first_ts: string;
  last_ts: string;
  bytes_on_disk: number;
  scan_ms: number;
}

export interface ThresholdRow {
  threshold: number;
  events: number;
  gauges_involved: number;
}

export interface BaselineRow {
  station: string;
  river: string;
  buckets: number;
  p50: number;
  p95: number;
  p99: number;
  peak: number;
}

export interface Helpline {
  helpline_id: number;
  name: string;
  number: string;
  organisation: string;
  scope: string;
  applies_to: string;
  verified: boolean;
  source: string;
  note: string;
}

export interface NewsItem {
  news_id: string;
  ts: string;
  title: string;
  source: string;
  url: string;
  query: string;
}

export interface PublicRisk {
  settlement: string;
  kind: string;
  river: string;
  lat: number;
  lon: number;
  population: number;
  warned_by_gauge: string;
  km_below_gauge: number;
  minutes_remaining: number;
  advice: string;
}

export interface PublicView {
  at_risk: PublicRisk[];
  people_at_risk: number;
  helplines: Helpline[];
  unverified_helplines: number;
}

export interface RiverGeometry {
  river: string;
  points: [number, number][];
  length_km: number;
}

export interface Blindspot {
  station: string;
  river: string;
  source: string;
  series: { day: string; discharge_m3s: number }[];
  event_day: { day: string; discharge_m3s: number } | null;
  baseline_mean: number;
  detector: { peak_rise: number | null; alerts: number } | null;
  finding: string;
}
