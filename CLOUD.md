# Switching between local ClickHouse and ClickHouse Cloud

Same code, one block of `.env`. Nothing else changes.

**Local** (default — survives a wifi drop, which is why the demo runs on it):

```
CLICKHOUSE_HOST=localhost
CLICKHOUSE_PORT=8124
CLICKHOUSE_USER=silentflood
CLICKHOUSE_PASSWORD=silentflood
CLICKHOUSE_SECURE=false
```

**Cloud** (bigger archive, and what a real deployment would use):

```
CLICKHOUSE_HOST=<your-instance>.<region>.<cloud>.clickhouse.cloud
CLICKHOUSE_PORT=8443
CLICKHOUSE_USER=default
CLICKHOUSE_PASSWORD=<your password>
CLICKHOUSE_SECURE=true
```

After switching, rebuild the archive against the new target:

```bash
cd backend
./.venv/Scripts/python.exe -m silentflood.cli analytics --bulk 50000000
```

Both were measured on this project: local held 50M rows with a 500 ms full scan,
Cloud held 100M with a 381 ms full scan and generated them in 39 seconds.

**The password belongs only in `.env`,** which is gitignored. If it has been
pasted into a chat, a screenshot or a slide, rotate it in the ClickHouse Cloud
console — a credential that has been shown to anyone is one to replace.
