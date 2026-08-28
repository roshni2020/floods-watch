# Silent Flood

**Detects a flood by how fast the river is rising, not by whether it is raining.**

On 26 August the Bhote Koshi rose about nine metres in half an hour under a
clear sky. Every rain-triggered early-warning system in the country was blind to
it, because they all watch the wrong variable. Rain is a *cause* of floods. It
is not the only one, and it is not the one that killed people that day.

This system watches the river instead. When a gauge climbs faster than rivers
climb, and there is no rainfall to account for it, it raises an alert — and then
tells a district officer which villages are downstream and how many minutes they
have left.

---

## The one thing to understand

**The detection is not in the application. It is in the database.**

A reading lands in `gauge_readings`. A statement trigger rolls it into a
five-minute bucket, measures the rate of rise against the last fifteen minutes,
sums the rainfall over the last six hours, and — if the river is climbing fast
and the sky is dry — writes a row to `alerts`. All of it inside the same
transaction as the insert that woke it.

No cron. No worker. No polling loop. Nothing in Python decides that a flood is
happening.

You can prove this in front of a judge in about fifteen seconds: **stop the API
server**, then insert one row by hand.

```bash
docker compose exec db psql -U silentflood -d silentflood -c "
  INSERT INTO gauge_readings (station_id, ts, level_m)
  VALUES (201, now(), (SELECT last_level + 4 FROM gauge_5min
                        WHERE station_id = 201 ORDER BY bucket DESC LIMIT 1));"

docker compose exec db psql -U silentflood -d silentflood -c "
  SELECT station, rise_m_per_hr, rain_mm_6h, note FROM v_active_alerts LIMIT 1;"
```

The alert is already there. It was written by the database, with the API down.

---

## Two databases, two jobs

This is the part to be able to defend in one sentence each.

**Postgres decides whether a flood is happening right now.** That needs a
trigger firing inside the same transaction as the reading, a foreign key to the
station, and an alert row that either exists or does not. It is a transactional
job.

**ClickHouse answers what has happened across every gauge, ever** — fast enough
that someone asks a second question. *"How often would a 0.5 m/hr threshold have
fired?"* is a scan over the whole archive, and it is the question that turns a
hand-picked number into a measured one.

Neither engine does the other's job well. Running one of each is the honest
answer, not a hedge.

| | Postgres | ClickHouse |
|---|---|---|
| Job | detect, now | explain, over years |
| Writes | trigger, per statement | bulk sync from Postgres |
| Rows here | 109,235 | 100,109,267 |
| Full scan | n/a (indexed point reads) | **381 ms** |

---

## Three tabs, three users

| Tab | Who it is for | What it answers |
|---|---|---|
| **War room** | district emergency officer | Is anything happening? Who do I warn? How long have they got? |
| **Analytics** | DHM / hydrology analyst | Is 0.5 m/hr the right threshold? What does it cost in false alarms? |
| **Ask** | an officer at 3 a.m. | Anything, in a sentence — LibreChat over MCP |

The Analytics tab produces a finding the project did not start with: at
0.5 m/hr the rule fires **618** times across all 15 gauges, most of it sensor
noise crossing the line. At 1.5 m/hr it fires **32** times across **4** gauges —
and those four are the Bhote Koshi gauges a real event involves. The 26 August
surge peaked above 20 m/hr, so raising the threshold would not have missed it.

That is the system criticising its own configuration with evidence, which is
worth more than a threshold nobody can justify.

---

## Running it

Needs Docker, Python 3.11+, and Node 20+.

```bash
cp .env.example .env

docker compose up -d                        # Postgres :5434, ClickHouse :8124

cd backend
python -m venv .venv
./.venv/Scripts/python.exe -m pip install -r requirements.txt   # Windows
# python -m venv .venv && .venv/bin/pip install -r requirements.txt   # macOS/Linux

./.venv/Scripts/python.exe -m silentflood.cli demo
./.venv/Scripts/python.exe -m silentflood.cli analytics --bulk 50000000
./.venv/Scripts/python.exe -m uvicorn silentflood.api:app --port 8010
```

```bash
cd web
npm install
npm run build      # the API then serves it at http://localhost:8010
# or: npm run dev  # hot reload on http://localhost:5180
```

Open **http://localhost:8010** and press **Replay 26 August**.

### What `demo` does

1. Applies the schema, the trigger and the four views.
2. Loads seven days of calm history for fifteen gauges (~109k readings).
3. Pulls live rainfall from Open-Meteo and the real earthquake catalogue from
   USGS FDSN — about 140 events a year at M3.5+ over the Nepal box.
4. Replays the real 26 August event at its real date, through the trigger, so
   the backtest has something to read.

`analytics` then builds the ClickHouse archive: it syncs what Postgres holds and
optionally generates a synthetic fleet to show the shape holds at national
scale. Those gauges use ids from 900000 up, are absent from the station table,
and never reach the map or the detector.

### ClickHouse Cloud

Local ClickHouse and ClickHouse Cloud are the same code. Point `.env` at the
Cloud host, set `CLICKHOUSE_PORT=8443` and `CLICKHOUSE_SECURE=true`, and re-run
`silentflood analytics`. Nothing else moves.

---

## The rule

Stored as a row in `detector_config`, read by every view and by the trigger, and
editable live from the dashboard. Change a number and the whole screen
re-decides.

| Setting | Default | Meaning |
|---|---|---|
| `rise_threshold_m_per_hr` | 0.5 | A rise this fast is not weather, it is an event |
| `dry_rain_mm_6h` | 2.0 | Under this much rain, nothing in the sky explains the rise |
| `lookback_minutes` | 15 | The window the rate is measured over — one noisy sensor tick must never alert on its own |
| `cooldown_minutes` | 20 | One gauge does not get to shout twice in the same emergency |
| `wave_speed_kmh` | 12 | Surge front speed, behind every ETA on the screen |

---

## The two demonstrations

### The control case — why this is not just a big-number alarm

**Benighat**, on the Trishuli, is rising at about 1.1 m/hr — well over the
threshold. It raises no alert, because 21 mm of rain fell over it in the last six
hours. The dashboard marks it **rain-explained**, in a different colour, with a
different icon and a different word.

That distinction is the entire project. A system that alerted on Benighat would
be crying wolf, and a district that is cried wolf at stops evacuating.

### The backtest — would it have caught the real one?

The 26 August readings are replayed through the same trigger that is running
live, and the alerts it writes carry August 2025 timestamps. The dashboard panel
reads them back:

| NPT | Gauge | |
|---|---|---|
| 15:29 | Kodari / Friendship Bridge | first alert, 3.0 m/hr, 0.0 mm rain |
| 15:59 | Liping | +30 min |
| **17:09** | **Barhabise** | **+100 min** |
| 18:09 | Lamosangu | +160 min |

Barhabise Bazar has 8,600 people. The gauge above it knew **100 minutes** before
the water arrived. That is the number the project exists to produce.

---

## The agent

LibreChat is embedded in the **Ask** tab and reaches the same Postgres the
dashboard reads, over MCP, with a **read-only** connection to the four views.

See [`librechat/AGENT.md`](librechat/AGENT.md) for the system prompt, the
embedding setup, and the CSP change LibreChat needs before it will render in a
frame. [`librechat/librechat.yaml`](librechat/librechat.yaml) is the MCP wiring.

The agent has no thresholds, no logic, and no ability to raise or clear an
alert. The database already decided; the agent's job is to say it in a sentence
someone can act on. An LLM that decides whether a flood is happening is a system
no disaster authority can certify. One that reads `v_active_alerts` and writes
*"Barhabise has 41 minutes, 8,600 people"* is a translator, and a wrong
translation is visibly wrong next to the row it came from.

The question to ask it on stage: *"Why did Liping alert but Benighat did not?"*

## Earthquakes

Seismicity is not decoration. The clear-sky floods this system exists to catch
are usually a landslide dam failing — something blocks a river, water backs up
behind it for hours, and then the blockage goes all at once. What dislodges the
hillside is usually a tremor.

So a quake near a gauge is never an alert on its own. It is the reason to
believe one when it comes, and it appears in the explanation beneath an alert:

> A magnitude 5.2 earthquake struck 55.6 km from this gauge on 26 August — the
> usual cause of a clear-sky flood is a landslide dam failing.

Those two events (M4.2 and M5.2, 26 August, in the Bhote Koshi headwaters) are
real rows from the USGS catalogue, not staging.

---

## What is real and what is modelled

Say this out loud on stage rather than waiting to be asked.

**Real:** the rivers and their courses; the settlements, their positions and
their approximate populations; rainfall over every gauge (Open-Meteo, live);
the earthquake catalogue for the Nepal box (USGS FDSN, live, ~140/year at
M3.5+); the shape and timing of the 26 August event.

**Modelled:** the minute-by-minute gauge telemetry, and the synthetic fleet in
ClickHouse used to show the query shape holds at national scale (ids >= 900000,
never shown on the map or fed to the detector). No public archive publishes
Nepali river levels at sub-daily resolution — the DHM river page has no API, and
scraping it was ruled out.

That absence is not an inconvenience to work around. **It is the finding.** The
reason nobody saw this flood coming is that nobody is watching these rivers at
the resolution a flood happens at. The detector here is thirty lines of SQL; the
part that does not exist is the gauges.

---

## Layout

```
backend/silentflood/
  schema.sql     tables, the trigger, and the four agent-facing views
  generate.py    baseline telemetry, the control case, the 26 August surge
  ingest.py      Open-Meteo rainfall and USGS earthquakes
  analytics.py   ClickHouse: the archive, the threshold sweep, the baselines
  api.py         thin FastAPI layer — every read is a SELECT against a view
  cli.py         init-db · seed · ingest · historical · replay · analytics · demo
web/src/
  App.tsx        the shell and the three tabs
  components/    map, charts, alerts, impact table, backtest, analytics, ask
librechat/       MCP wiring and the agent's system prompt
```

### Notes on two decisions

**No map tiles.** The map is drawn from coordinates in inline SVG. A tile layer
is a request to someone else's server, and this screen has to work on conference
wifi and in a district office with no internet.

**Three charts, not one.** Level (metres), rate of rise (m/hr) and rainfall (mm)
share an x-axis but never a y-axis. A dual-axis chart would make the crossing
point of two lines look meaningful when it means nothing — and comparing those
two lines *is* the argument, so it has to be an honest comparison.
#   f l o o d s - w a t c h  
 #   f l o o d s - w a t c h  
 