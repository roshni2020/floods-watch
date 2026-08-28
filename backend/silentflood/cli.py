"""Command line entry point.

    python -m silentflood.cli demo      # everything, in the right order
"""

from __future__ import annotations

import argparse
import sys

from . import analytics, generate, ingest
from .db import close_pool, health, init_db, query


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="silentflood")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("init-db", help="create the schema, the trigger and the views")

    seed = sub.add_parser("seed", help="load stations, settlements and calm history")
    seed.add_argument("--days", type=int, default=7)
    seed.add_argument("--interval", type=int, default=60, help="seconds between readings")

    sub.add_parser("ingest", help="pull live quakes and rainfall")

    ch = sub.add_parser("analytics", help="build the ClickHouse archive and sync it")
    ch.add_argument("--bulk", type=int, default=0,
                    help="also generate N synthetic rows to prove scale")
    sub.add_parser("historical", help="plant the real 26 Aug 2025 event at its real date")

    replay = sub.add_parser("replay", help="run the 26 Aug surge into the live table")
    replay.add_argument("--lead", type=int, default=40, help="minutes into the surge")

    sub.add_parser("status", help="row counts and detector settings")
    sub.add_parser("clear-alerts", help="reset between rehearsals")

    demo = sub.add_parser("demo", help="init-db, ingest, seed, historical — ready to replay")
    demo.add_argument("--days", type=int, default=7)

    args = parser.parse_args(argv)

    if args.command == "init-db":
        init_db()
        print("schema applied")

    elif args.command == "seed":
        init_db()
        stations, settlements = generate.seed_reference()
        rows = generate.seed_baseline(days=args.days, interval_seconds=args.interval)
        print(f"{stations} stations, {settlements} settlements, {rows:,} readings")

    elif args.command == "ingest":
        print(f"quakes: {ingest.ingest_quakes()}, "
              f"rainfall: {ingest.ingest_rainfall()}, "
              f"discharge: {ingest.ingest_discharge()}, "
              f"news: {ingest.ingest_news()}, "
              f"helplines: {ingest.load_helplines()}")

    elif args.command == "analytics":
        analytics.init()
        print(f"synced: {analytics.sync_from_postgres()}")
        if args.bulk:
            print(f"bulk: {analytics.bulk_generate(args.bulk)}")
        s = analytics.scale()
        print(f"archive: {s['readings']:,} rows, "
              f"{s['bytes_on_disk'] / 1e6:.0f} MB, full scan {s['scan_ms']} ms")

    elif args.command == "historical":
        print(f"{generate.seed_historical_event():,} readings planted at 26 Aug 2025")

    elif args.command == "replay":
        result = generate.replay_now(lead_minutes=args.lead)
        print(result)
        for row in query("SELECT station, rise_m_per_hr, rain_mm_6h, note FROM v_active_alerts"):
            print(f"  ALERT  {row['station']}: {row['note']}")

    elif args.command == "status":
        for key, value in health().items():
            print(f"{key:>16}: {value}")

    elif args.command == "clear-alerts":
        print(f"deleted {generate.clear_alerts()} alerts")

    elif args.command == "demo":
        init_db()
        print("schema applied")
        generate.seed_reference()
        rows = generate.seed_baseline(days=args.days)
        print(f"{rows:,} readings of calm history")
        # Live feeds come after the seed, which truncates rainfall. The control
        # station keeps its generated rain so the "rise with rain does not
        # alert" case is there to point at.
        try:
            held = {generate.CONTROL_STATION}
            print(f"live feeds: quakes {ingest.ingest_quakes()}, "
                  f"rainfall {ingest.ingest_rainfall(exclude_stations=held)} "
                  f"(generated rainfall kept at station {generate.CONTROL_STATION})")
            print(f"real river discharge: {ingest.ingest_discharge()} daily rows")
            print(f"news: {ingest.ingest_news()} articles, "
                  f"helplines: {ingest.load_helplines()} contacts")
        except Exception as exc:  # noqa: BLE001 - offline is survivable, say so
            print(f"live feeds unavailable ({exc}); continuing with generated data")
        print(f"{generate.seed_historical_event():,} readings planted at 26 Aug 2025")
        print("\nready. POST /api/replay to fire the demo.")

    close_pool()
    return 0


if __name__ == "__main__":
    sys.exit(main())
