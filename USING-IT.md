# Using Silent Flood

Start here. `README.md` explains *why* it is built the way it is; this explains
*how to drive it*.

---

## Start it

Three things have to be running: the databases, the API, the built frontend.

```bash
# 1. Databases (Postgres 5434, ClickHouse 8124)
docker compose up -d

# 2. Data + API
cd backend
./.venv/Scripts/python.exe -m silentflood.cli demo        # ~30 s
./.venv/Scripts/python.exe -m silentflood.cli analytics   # ClickHouse archive
./.venv/Scripts/python.exe -m uvicorn silentflood.api:app --port 8010

# 3. Frontend (once; the API then serves it)
cd web && npm run build
```

Open **http://localhost:8010**.

If a port is taken, that is normal on a machine with other projects — change it
in `docker-compose.yml` **and** `.env` together.

---

## The four tabs

### War room — for a district emergency officer

The default. It answers one question: *is a flood happening, and who is in its
path.*

- **Verdict bar** across the top: how many gauges are rising with no rain to
  explain it, and how long the nearest settlement has.
- **Active alerts** (left): one card per gauge. Click one to load it on the right.
- **The rule** (left): edit any number and press Tab. The whole screen
  re-decides, because those values live in a Postgres table every view reads.
- **Gauge network** (centre): red pulse = alerting, amber = rising, teal = rising
  but the rain explains it, green = steady. Orange dots are settlements in the
  path. Click any gauge.
- **Who is in the water's path** (centre): sorted by who has least time. This is
  the table an officer acts on.
- **Right column**: three charts for the selected gauge — level, rate of rise
  with the threshold drawn on it, and rainfall. Then *why this fired*, in plain
  sentences, and the backtest.

### Public — for a person who lives beside the river

Plain language, no jargon. Places in the path with a countdown and one
instruction each; emergency numbers; real headlines with links.

### Analytics — for a hydrologist

ClickHouse. How big the archive is, how long a full scan takes, what each
candidate threshold would have cost, and how fast each river normally moves.

### Ask — LibreChat

Empty until LibreChat is running. See below.

---

## Driving the demo

**Press `Replay 26 August`.** That injects the real surge into the live table.
The trigger detects it, alerts appear, the map lights up, countdowns start.

**`Reset`** clears alerts so you can run it again. Rehearse it twice.

The three things worth showing, in this order:

**1. It detects without the application.** Stop the API. Then:

```bash
docker compose exec db psql -U silentflood -d silentflood -c "
  INSERT INTO gauge_readings (station_id, ts, level_m)
  VALUES (201, now(), (SELECT last_level + 4 FROM gauge_5min
                        WHERE station_id = 201 ORDER BY bucket DESC LIMIT 1));"

docker compose exec db psql -U silentflood -d silentflood -c "
  SELECT station, rise_m_per_hr, rain_mm_6h FROM v_active_alerts LIMIT 1;"
```

The alert is already there, written by a trigger, with the API down.

**2. It does not cry wolf.** In the gauge list, find **Benighat**. It is rising
at about 1 m/hr — over the threshold — and it is marked **rain-explained**, not
alerting, because 21 mm of rain fell on it. That is the distinction the whole
project exists to draw.

**3. It criticises its own rule.** Analytics tab: at 0.5 m/hr the rule fires 618
times across all 15 gauges. At 1.5 m/hr it fires 32 times across the 4 gauges a
real event involves — and the 26 August surge peaked above 20 m/hr, so raising
it would have missed nothing.

---

## Connecting LibreChat

The Ask tab shows setup instructions until LibreChat answers.

```bash
git clone https://github.com/danny-avila/LibreChat && cd LibreChat
cp .env.example .env
```

Put your model key in **LibreChat's** `.env` — this project needs none, on
purpose, because the detector must never depend on a model being reachable:

```
ANTHROPIC_API_KEY=sk-ant-...
DOMAIN_CLIENT=http://localhost:8010
ALLOW_EMBEDDING=true
```

Then:

```bash
cp ../Flood\ watch/librechat/librechat.yaml .
docker compose up -d
```

Create an agent, attach the `silent-flood` MCP server, and paste the system
prompt from `librechat/AGENT.md`.

Ask it: ***"Why did Liping alert but Benighat did not?"***

---

## Keeping the data fresh

```bash
./.venv/Scripts/python.exe -m silentflood.cli ingest     # rain, quakes, news, helplines
./.venv/Scripts/python.exe -m silentflood.cli analytics  # re-sync ClickHouse
```

| Command | What it does |
|---|---|
| `init-db` | Apply the schema. Safe to re-run; that is how you pick up an edit. |
| `seed --days N` | Regenerate calm history. More days = more rows. |
| `ingest` | Live rainfall, the USGS earthquake catalogue, news, helplines. |
| `historical` | Re-plant the 26 August event so the backtest has data. |
| `replay --lead N` | Fire the demo from the command line. |
| `analytics --bulk N` | Rebuild the ClickHouse archive, optionally with N synthetic rows. |
| `status` | Row counts and current detector settings. |

---

## Before anyone real uses this

**Verify the phone numbers.** Every row in `data/helplines.csv` is
`verified=false`. They are seeded from public knowledge and nobody on this
project has dialled them. The Public tab says so in an orange box, and the agent
is instructed to repeat it. Phone each one or check it against the authority's
own current published material, then set `verified=true` and fill in `source`.

A wrong number in a flood warning is worse than no number, because someone dials
it while water is rising and gets nothing.

**Rotate the ClickHouse Cloud password** if it has ever been pasted into a chat,
a screenshot, or a slide. `.env` is gitignored, so it will not be committed —
but a credential that has been shown to anyone is a credential to replace.

**Say what is modelled.** The rivers, settlements, populations, rainfall,
earthquakes and the shape of the 26 August event are real. The minute-by-minute
gauge telemetry is not, because no public archive publishes Nepali river levels
at that resolution. That absence is the finding, not an embarrassment: the
detector is thirty lines of SQL, and the part that does not exist is the gauges.
