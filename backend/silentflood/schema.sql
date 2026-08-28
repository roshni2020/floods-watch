-- ===========================================================================
-- Silent Flood — PostgreSQL schema
--
-- The claim this project makes is that the detection does not live in an
-- application. It lives in the database. A reading lands, a trigger rolls it
-- into a five-minute bucket, measures how fast the river is climbing, checks
-- whether any rain could explain it, and writes an alert row. No cron, no
-- worker, no polling loop is involved in deciding that a flood is happening.
--
-- That is the thing to show a judge: stop the API, insert one row by hand with
-- psql, and the alert still appears.
-- ===========================================================================

-- --------------------------------------------------------------------------
-- Reference: who is measuring, and who is downstream of them.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stations (
    station_id     integer PRIMARY KEY,
    name           text        NOT NULL,
    river          text        NOT NULL,
    basin          text        NOT NULL,
    lat            real        NOT NULL,
    lon            real        NOT NULL,
    -- Chainage along the river from its headwater reference point. Every
    -- distance and every ETA in this system is a difference of two of these.
    km_downstream  real        NOT NULL,
    base_level_m   real        NOT NULL
);

CREATE TABLE IF NOT EXISTS settlements (
    settlement_id  serial PRIMARY KEY,
    name           text        NOT NULL,
    lat            real        NOT NULL,
    lon            real        NOT NULL,
    kind           text        NOT NULL,   -- village | school | health_post | bridge
    river          text        NOT NULL,
    km_downstream  real        NOT NULL,
    population     integer     NOT NULL DEFAULT 0,
    UNIQUE (name, river)
);

-- Provenance and fit, added when the geography moved to OpenStreetMap.
-- osm_id marks a row as real and re-importable; offset_km is how far the place
-- actually sits from the river centreline, which is the number that says
-- whether an ETA for it means anything.
ALTER TABLE settlements ADD COLUMN IF NOT EXISTS osm_id text;
ALTER TABLE settlements ADD COLUMN IF NOT EXISTS offset_km real;
ALTER TABLE stations    ADD COLUMN IF NOT EXISTS offset_km real;

CREATE INDEX IF NOT EXISTS settlements_river_km ON settlements (river, km_downstream);

-- River centrelines from OSM, stored so the map draws the real course of the
-- river rather than straight lines between gauges.
CREATE TABLE IF NOT EXISTS river_geometry (
    river     text PRIMARY KEY,
    points    jsonb NOT NULL,      -- [[lat, lon], ...] ordered source -> mouth
    length_km real  NOT NULL
);

-- --------------------------------------------------------------------------
-- Raw signals.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS gauge_readings (
    station_id  integer     NOT NULL REFERENCES stations (station_id),
    ts          timestamptz NOT NULL,
    level_m     real        NOT NULL,
    PRIMARY KEY (station_id, ts)
);

CREATE TABLE IF NOT EXISTS rainfall (
    station_id  integer     NOT NULL REFERENCES stations (station_id),
    ts          timestamptz NOT NULL,
    precip_mm   real        NOT NULL,
    PRIMARY KEY (station_id, ts)
);

CREATE TABLE IF NOT EXISTS quakes (
    quake_id  text PRIMARY KEY,
    ts        timestamptz NOT NULL,
    lat       double precision NOT NULL,
    lon       double precision NOT NULL,
    depth_km  real,
    mag       real,
    place     text,
    -- Computed once at ingest: which gauge this tremor is closest to, and how
    -- far. A quake 12 km from Liping is context for a Liping alert; the same
    -- quake 400 km away is not, and nobody should have to work that out in a
    -- query written at three in the morning.
    nearest_station_id integer REFERENCES stations (station_id),
    nearest_km         real
);

-- `CREATE TABLE IF NOT EXISTS` silently does nothing when the table is already
-- there, so a column added later never appears on a database that predates it.
-- These make the whole file re-appliable to an existing deployment, which is
-- the only property that makes `init-db` safe to run without thinking.
ALTER TABLE quakes ADD COLUMN IF NOT EXISTS nearest_station_id integer REFERENCES stations (station_id);
ALTER TABLE quakes ADD COLUMN IF NOT EXISTS nearest_km real;

CREATE INDEX IF NOT EXISTS quakes_ts      ON quakes (ts DESC);
CREATE INDEX IF NOT EXISTS quakes_station ON quakes (nearest_station_id, ts DESC);

-- --------------------------------------------------------------------------
-- Real river discharge, from GloFAS via the Open-Meteo flood API.
--
-- This is the best river data the public can get for these rivers, and it is
-- here to be compared against, not detected on. It is a DAILY MEAN: on
-- 26 August 2025 it records 15.4 m3/s at Barhabise, lower than the day before,
-- on the day a nine-metre surge came down that valley.
--
-- That is not an error in the data. A daily average cannot represent a flood
-- that arrives and leaves inside half an hour. It is the clearest statement of
-- why this project exists, and it is real, checkable, and not ours.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS river_discharge (
    station_id   integer NOT NULL REFERENCES stations (station_id),
    day          date    NOT NULL,
    discharge_m3s real,
    PRIMARY KEY (station_id, day)
);

-- --------------------------------------------------------------------------
-- Public-facing reference: who to call, and what is being reported.
--
-- Both of these exist so that neither the dashboard nor the agent ever has to
-- produce an emergency phone number or a news claim from memory. If it is not
-- a row here, it does not get said.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS helplines (
    helpline_id  serial PRIMARY KEY,
    name         text NOT NULL,
    number       text NOT NULL,
    organisation text NOT NULL,
    scope        text NOT NULL DEFAULT 'national',  -- national | district | river
    applies_to   text NOT NULL DEFAULT '',
    -- false until a human has actually confirmed the number. Everything that
    -- displays a helpline is required to show this, because an unverified
    -- emergency number that looks verified is the worst thing here.
    verified     boolean NOT NULL DEFAULT false,
    source       text NOT NULL DEFAULT '',
    note         text NOT NULL DEFAULT '',
    UNIQUE (name, number)
);

CREATE TABLE IF NOT EXISTS news (
    news_id      text PRIMARY KEY,     -- the article URL: dedupes on its own
    ts           timestamptz NOT NULL,
    title        text NOT NULL,
    source       text NOT NULL,
    url          text NOT NULL,
    query        text NOT NULL DEFAULT '',
    fetched_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS news_ts ON news (ts DESC);

-- --------------------------------------------------------------------------
-- The rule, kept as data so it can be tuned and read by anyone — including the
-- LibreChat agent, which is asked to quote it when it explains an alert.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS detector_config (
    id                     boolean PRIMARY KEY DEFAULT true CHECK (id),
    rise_threshold_m_per_hr real   NOT NULL DEFAULT 0.5,
    dry_rain_mm_6h          real   NOT NULL DEFAULT 2.0,
    lookback_minutes        integer NOT NULL DEFAULT 15,
    cooldown_minutes        integer NOT NULL DEFAULT 20,
    wave_speed_kmh          real   NOT NULL DEFAULT 12.0
);

INSERT INTO detector_config (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- --------------------------------------------------------------------------
-- Five-minute rollup. Maintained by the trigger below, never written directly.
-- Small enough to catch a wall of water, large enough to stay cheap.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS gauge_5min (
    station_id   integer     NOT NULL REFERENCES stations (station_id),
    bucket       timestamptz NOT NULL,
    first_level  real        NOT NULL,
    first_ts     timestamptz NOT NULL,
    last_level   real        NOT NULL,
    last_ts      timestamptz NOT NULL,
    n_readings   integer     NOT NULL,
    PRIMARY KEY (station_id, bucket)
);

CREATE TABLE IF NOT EXISTS alerts (
    alert_id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    station_id    integer     NOT NULL REFERENCES stations (station_id),
    ts            timestamptz NOT NULL,
    rise_m_per_hr real        NOT NULL,
    level_m       real        NOT NULL,
    rain_mm_6h    real        NOT NULL,
    note          text        NOT NULL
);

CREATE INDEX IF NOT EXISTS alerts_ts       ON alerts (ts DESC);
CREATE INDEX IF NOT EXISTS alerts_station  ON alerts (station_id, ts DESC);

-- ===========================================================================
-- The detector.
--
-- One statement-level trigger, two steps. It runs inside the same transaction
-- as the insert that woke it, so an alert is never out of step with the data
-- that caused it.
-- ===========================================================================

CREATE OR REPLACE FUNCTION fn_rollup_and_detect() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    cfg detector_config%ROWTYPE;
BEGIN
    SELECT * INTO cfg FROM detector_config WHERE id;

    ----------------------------------------------------------------------
    -- Step 1: fold the new readings into their five-minute buckets.
    --
    -- A bucket can be touched more than once (a backfill, a replay, a live
    -- reading arriving late), so the merge has to keep whichever edge is
    -- genuinely earliest and latest rather than trusting arrival order.
    ----------------------------------------------------------------------
    WITH agg AS (
        SELECT
            station_id,
            date_bin('5 minutes', ts, TIMESTAMPTZ '2000-01-01 00:00:00+00') AS bucket,
            (array_agg(level_m ORDER BY ts ASC))[1]  AS first_level,
            min(ts)                                  AS first_ts,
            (array_agg(level_m ORDER BY ts DESC))[1] AS last_level,
            max(ts)                                  AS last_ts,
            count(*)::int                            AS n_readings
        FROM new_readings
        GROUP BY 1, 2
    )
    INSERT INTO gauge_5min AS g
        (station_id, bucket, first_level, first_ts, last_level, last_ts, n_readings)
    SELECT * FROM agg
    ON CONFLICT (station_id, bucket) DO UPDATE SET
        first_level = CASE WHEN EXCLUDED.first_ts < g.first_ts
                           THEN EXCLUDED.first_level ELSE g.first_level END,
        first_ts    = LEAST(g.first_ts, EXCLUDED.first_ts),
        last_level  = CASE WHEN EXCLUDED.last_ts > g.last_ts
                           THEN EXCLUDED.last_level ELSE g.last_level END,
        last_ts     = GREATEST(g.last_ts, EXCLUDED.last_ts),
        n_readings  = g.n_readings + EXCLUDED.n_readings;

    ----------------------------------------------------------------------
    -- Step 2: for every bucket just touched, ask the two questions.
    --
    --   Is the river climbing faster than rivers climb?
    --   Is there any rain that would explain it?
    --
    -- Rainfall-triggered systems only ask the first question, and only after
    -- the second one has already answered itself. On 26 August the sky was
    -- clear, so every one of them stayed silent. Asking both is the project.
    ----------------------------------------------------------------------
    INSERT INTO alerts (station_id, ts, rise_m_per_hr, level_m, rain_mm_6h, note)
    SELECT
        r.station_id,
        r.last_ts,
        r.rise_m_per_hr,
        r.last_level,
        r.rain_mm_6h,
        format(
            '%s at %s is rising %s m/hr with %s mm of rain in the last 6 hours. '
            'Threshold is %s m/hr under %s mm. No rainfall explains this rise.',
            r.river, r.station,
            -- numeric, not float8: the note is prose and needs its trailing
            -- decimal place ("0.50 m/hr", not "0.5").
            round(r.rise_m_per_hr::numeric, 2), round(r.rain_mm_6h::numeric, 1),
            round(cfg.rise_threshold_m_per_hr::numeric, 2),
            round(cfg.dry_rain_mm_6h::numeric, 1)
        )
    FROM (
        SELECT DISTINCT ON (g.station_id)
            g.station_id,
            s.name  AS station,
            s.river AS river,
            g.last_ts,
            g.last_level,
            -- Rate measured against the earliest bucket still inside the
            -- lookback window, not against the previous reading. One noisy
            -- sensor tick must never be able to raise an alert on its own.
            (g.last_level - prev.first_level) * 3600.0
                / GREATEST(EXTRACT(epoch FROM (g.last_ts - prev.first_ts)), 1) AS rise_m_per_hr,
            COALESCE((
                SELECT sum(rf.precip_mm)
                FROM rainfall rf
                WHERE rf.station_id = g.station_id
                  AND rf.ts > g.last_ts - INTERVAL '6 hours'
                  AND rf.ts <= g.last_ts
            ), 0)::real AS rain_mm_6h
        FROM gauge_5min g
        JOIN stations s ON s.station_id = g.station_id
        JOIN LATERAL (
            SELECT p.first_level, p.first_ts
            FROM gauge_5min p
            WHERE p.station_id = g.station_id
              AND p.bucket <= g.bucket
              AND p.bucket >= g.bucket - make_interval(mins => cfg.lookback_minutes)
            ORDER BY p.bucket ASC
            LIMIT 1
        ) prev ON true
        WHERE (g.station_id, g.bucket) IN (
            SELECT station_id,
                   date_bin('5 minutes', ts, TIMESTAMPTZ '2000-01-01 00:00:00+00')
            FROM new_readings
        )
        ORDER BY g.station_id, g.bucket DESC
    ) r
    WHERE r.rise_m_per_hr >= cfg.rise_threshold_m_per_hr
      AND r.rain_mm_6h    <  cfg.dry_rain_mm_6h
      -- One station does not get to shout twice in the same emergency.
      --
      -- The upper bound matters as much as the lower one. Without it, an alert
      -- with a later timestamp suppresses an earlier one, so replaying a past
      -- event on a system that has already alerted for today silently drops
      -- exactly the alerts you were trying to check. A cooldown looks
      -- backwards from the reading, never forwards.
      AND NOT EXISTS (
          SELECT 1 FROM alerts a
          WHERE a.station_id = r.station_id
            AND a.ts > r.last_ts - make_interval(mins => cfg.cooldown_minutes)
            AND a.ts <= r.last_ts
      );

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_gauge_readings_detect ON gauge_readings;
CREATE TRIGGER trg_gauge_readings_detect
    AFTER INSERT ON gauge_readings
    REFERENCING NEW TABLE AS new_readings
    FOR EACH STATEMENT
    EXECUTE FUNCTION fn_rollup_and_detect();

-- ===========================================================================
-- Agent-facing views.
--
-- Everything hard lives here so the LibreChat agent only ever writes trivial
-- SQL. An agent under time pressure writes bad complex queries; it writes
-- SELECT * FROM v_active_alerts correctly every single time.
-- ===========================================================================

-- Dropped rather than replaced: CREATE OR REPLACE VIEW refuses to change a
-- column's type, so a re-run after editing one of these would fail on a schema
-- that is meant to be re-appliable at any time.
-- Dropped in dependency order, dependants first. v_public_risk is built on
-- v_downstream, so dropping v_downstream while it exists fails. CASCADE would
-- also work and is worse: it would silently drop whatever else had come to
-- depend on these, which on a live database is how a view disappears without
-- anyone noticing until a screen goes blank.
DROP VIEW IF EXISTS v_public_risk;
DROP VIEW IF EXISTS v_downstream;
DROP VIEW IF EXISTS v_active_alerts;
DROP VIEW IF EXISTS v_station_rate;

-- Where every station stands right now, and whether its rise has any rain to
-- explain it. `silent` is the entire thesis of the project in one column.
CREATE VIEW v_station_rate AS
SELECT
    s.station_id,
    s.name    AS station,
    s.river,
    s.basin,
    s.lat,
    s.lon,
    s.km_downstream,
    g.bucket,
    round(g.last_level::numeric, 3)::float8                          AS level_m,
    round(((g.last_level - prev.first_level) * 3600.0
           / GREATEST(EXTRACT(epoch FROM (g.last_ts - prev.first_ts)), 1))::numeric, 3)
           ::float8                                           AS rise_m_per_hr,
    round(COALESCE(rain.rain_mm_6h, 0)::numeric, 2)::float8           AS rain_mm_6h,
    g.n_readings,
    EXTRACT(epoch FROM (now() - g.last_ts))::int / 60         AS staleness_minutes,
    ((g.last_level - prev.first_level) * 3600.0
        / GREATEST(EXTRACT(epoch FROM (g.last_ts - prev.first_ts)), 1)
     ) >= cfg.rise_threshold_m_per_hr
    AND COALESCE(rain.rain_mm_6h, 0) < cfg.dry_rain_mm_6h     AS silent
FROM stations s
CROSS JOIN detector_config cfg
LEFT JOIN LATERAL (
    SELECT * FROM gauge_5min g2
    WHERE g2.station_id = s.station_id
    ORDER BY g2.bucket DESC
    LIMIT 1
) g ON true
LEFT JOIN LATERAL (
    SELECT p.first_level, p.first_ts
    FROM gauge_5min p
    WHERE p.station_id = s.station_id
      AND p.bucket <= g.bucket
      AND p.bucket >= g.bucket - make_interval(mins => cfg.lookback_minutes)
    ORDER BY p.bucket ASC
    LIMIT 1
) prev ON true
LEFT JOIN LATERAL (
    SELECT sum(rf.precip_mm) AS rain_mm_6h
    FROM rainfall rf
    WHERE rf.station_id = s.station_id
      AND rf.ts > now() - INTERVAL '6 hours'
) rain ON true;

-- Alerts from the last six hours, already joined to the station that raised
-- them. Nothing should ever have to join alerts by hand.
CREATE VIEW v_active_alerts AS
SELECT
    a.alert_id,
    a.ts,
    a.station_id,
    s.name  AS station,
    s.river,
    s.lat,
    s.lon,
    round(a.rise_m_per_hr::numeric, 3)::float8 AS rise_m_per_hr,
    round(a.level_m::numeric, 3)::float8       AS level_m,
    round(a.rain_mm_6h::numeric, 2)::float8    AS rain_mm_6h,
    a.note,
    EXTRACT(epoch FROM (now() - a.ts))::int / 60 AS age_minutes
FROM alerts a
JOIN stations s ON s.station_id = a.station_id
WHERE a.ts > now() - INTERVAL '6 hours'
ORDER BY a.ts DESC;

-- Who is in the water's path, and how long they have left.
--
-- Wave speed comes from detector_config and is 12 km/h by default. In the
-- steep valleys these rivers run through a surge front moves far faster than
-- the mean flow; 12 is a defensible round number, and it gets said out loud
-- rather than buried. Change one row in detector_config and every ETA moves.
CREATE VIEW v_downstream AS
SELECT
    a.alert_id,
    a.ts AS alert_ts,
    s.name  AS station,
    s.river,
    t.settlement_id,
    t.name  AS settlement,
    t.kind,
    t.lat,
    t.lon,
    t.population,
    round((t.km_downstream - s.km_downstream)::numeric, 1)::float8 AS km_below_gauge,
    round(((t.km_downstream - s.km_downstream) / cfg.wave_speed_kmh * 60)::numeric)::int
        AS eta_minutes,
    round(((t.km_downstream - s.km_downstream) / cfg.wave_speed_kmh * 60)::numeric)::int
        - (EXTRACT(epoch FROM (now() - a.ts))::int / 60) AS minutes_remaining
FROM alerts a
CROSS JOIN detector_config cfg
JOIN stations s    ON s.station_id = a.station_id
JOIN settlements t ON t.river = s.river AND t.km_downstream > s.km_downstream
WHERE a.ts > now() - INTERVAL '6 hours'
ORDER BY a.ts DESC, km_below_gauge ASC;

-- ---------------------------------------------------------------------------
-- The public view.
--
-- The war room shows rates of rise and metres. A person standing near a river
-- needs three things and no others: am I in the path, how long have I got, and
-- who do I call. This view answers the first two in one row.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW v_public_risk AS
SELECT * FROM (
    -- One row per place, not per alert. A gauge escalates as the water climbs,
    -- so the same village appears against several alerts from the same
    -- emergency; showing Tatopani three times with three different countdowns
    -- is how a warning stops being believed. Keep the newest alert's estimate.
    SELECT DISTINCT ON (d.settlement, d.river)
        d.settlement,
        d.kind,
        d.river,
        d.lat,
        d.lon,
        d.population,
        d.station              AS warned_by_gauge,
        d.km_below_gauge,
        d.minutes_remaining,
        CASE
            WHEN d.minutes_remaining <= 0  THEN 'the surge has already passed here'
            WHEN d.minutes_remaining <= 20 THEN 'move to high ground now'
            WHEN d.minutes_remaining <= 60 THEN 'leave the riverbank and move uphill'
            ELSE 'be ready to move away from the river'
        END                    AS advice
    FROM v_downstream d
    WHERE d.alert_ts > now() - INTERVAL '6 hours'
    ORDER BY d.settlement, d.river, d.alert_ts DESC
) r
-- Places that can still be warned come first, soonest first. Somewhere the
-- water has already reached is a fact, not an instruction, and it belongs
-- below the places where acting still changes the outcome.
ORDER BY (r.minutes_remaining <= 0), r.minutes_remaining;
