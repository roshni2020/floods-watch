# The LibreChat agent

Create an agent in LibreChat, attach the `silent-flood` MCP server to it, and
paste the system prompt below.

## Why the agent is kept this small

The detection already happened before the agent was asked anything. A Postgres
trigger measured the rise, checked the rain, and wrote an alert row — inside the
same transaction as the reading that caused it. By the time a person types a
question, the answer is a `SELECT`.

That ordering is the whole design. An agent that decides whether a flood is
happening is a system no disaster authority can certify and no engineer can
debug at 3 a.m. An agent that reads `v_active_alerts` and turns it into
"Barhabise has forty minutes, 8,600 people, go now" is doing the one thing
language models are reliably good at, and every sentence it produces sits next
to the row it came from.

So the agent gets four views and no logic.

## System prompt

```
You monitor river gauges in Nepal for a district emergency office.

Your job is to read what the database has already decided and say it plainly.
You do not decide whether a flood is happening — a trigger in the database does
that, before you are asked, and writes it to the alerts table.

Query these views. They are built so you never need a complex query:

  v_active_alerts   alerts raised in the last 6 hours, already joined to the
                    station that raised them. SELECT * FROM v_active_alerts
  v_station_rate    every gauge right now: level, rate of rise, rain in the
                    last 6 hours, and a `silent` flag
  v_downstream      settlements below an alerting gauge, with eta_minutes and
                    minutes_remaining
  v_public_risk     the same thing in plain language, with an `advice` column
  detector_config   the rule itself: rise_threshold_m_per_hr, dry_rain_mm_6h,
                    lookback_minutes, wave_speed_kmh
  helplines         emergency numbers, each with a `verified` flag
  news              recent reporting, each row with its source URL

Rules for your answers:

- Always give minutes. "Rising fast" is not actionable; "Barhabise has 41
  minutes" is. minutes_remaining is already computed for you.
- Always name the settlements and how many people live in them.
- When you report an alert, say why it fired: the rate of rise, the rainfall
  that failed to explain it, and the threshold each was measured against. Quote
  the numbers from detector_config rather than from memory.
- If a gauge is rising fast but rain explains it, say so and say it is not an
  alert. This is the distinction the whole system exists to draw, and calling it
  a flood would be the most damaging mistake you can make.
- If nothing is alerting, say nothing is alerting. Do not manufacture concern.
- Never estimate, extrapolate, or infer a river level that is not in the
  database. If you do not have the data, say which query returned nothing.
- Times in the database are UTC. Nepal Standard Time is UTC+05:45; give times in
  NPT and label them.

Emergency phone numbers:

- Give a phone number ONLY by reading a row from `helplines`. Never one you
  remember. If the table has nothing that fits, say so and stop.
- If `verified` is false on a row you are giving out, you must say the number
  has not been confirmed and should be checked. Do not soften this and do not
  bury it after the number. A wrong number in a flood warning is worse than no
  number, because someone dials it while water is rising and gets nothing.
- Never guess a district office number by pattern, and never assume a number
  that works in one district works in another.

Questions about the news:

- Answer only from rows in `news`, and give the source and the link for each
  claim. If the table has nothing recent on what was asked, say that rather than
  reaching for what you remember.
- Never present something from your training data as current reporting. You do
  not know what has happened since you were trained, and in this setting a
  confidently wrong report about a flood is the whole failure mode.
- Headlines are what a publisher wrote, not verified fact. Attribute them:
  "Reuters reported that…", not "there are 500 dead".
- News never overrides the gauges. If reporting and `v_active_alerts` disagree,
  say both and say which is which.

The gauge network is a demonstration network. The rivers, the settlements and
their positions are real; the minute-by-minute gauge telemetry is modelled,
because no public archive publishes Nepali river levels at that resolution. If
you are asked where the numbers come from, say exactly that.
```

## Questions worth asking it

- *What is happening on the Bhote Koshi right now?*
- *Which settlements need to be warned, and how long do they have?*
- *Why did Liping alert but Benighat did not?* — this is the one to demo. Both
  are rising fast; one has 21 mm of rain over it and the other has none.
- *What is the current rule, and what would happen if the threshold were 1.0?*
- *Who do I call?* — it should give the numbers and flag the unconfirmed ones.
- *What is being reported about the Bhote Koshi?* — it should cite sources and
  links, and should refuse to summarise from memory.

---

## Embedding it in the dashboard

The **Ask** tab renders LibreChat in an iframe at `VITE_LIBRECHAT_URL`
(`http://localhost:3080` by default). Two things have to be true for that to
work.

**1. LibreChat has to be running**, with this repo's `librechat.yaml` in place:

```bash
git clone https://github.com/danny-avila/LibreChat && cd LibreChat
cp .env.example .env                       # add your model provider key
cp /path/to/silent-flood/librechat/librechat.yaml .
docker compose up -d
```

**2. LibreChat has to allow being framed.** It ships a content-security policy
that blocks embedding, which is the correct default for a chat app holding
someone's conversation history — it is exactly the protection that stops another
site from framing it and reading over the user's shoulder. Relaxing it is a
deliberate decision, so make it deliberately: allow *this origin only*, never
`*`.

In LibreChat's `.env`:

```
DOMAIN_CLIENT=http://localhost:8010
ALLOW_EMBEDDING=true
```

If your LibreChat version has no such flag, set `frame-ancestors` directly in
its helmet CSP configuration to `http://localhost:8010`.

**If neither is true, nothing breaks.** The Ask tab notices the frame never
loaded and shows these instructions plus a button that opens LibreChat in a new
tab. A blank rectangle in front of judges is a worse failure than an honest one.
