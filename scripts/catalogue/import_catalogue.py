#!/usr/bin/env python3
"""
Load a scraped catalogue JSON file into Supabase.

    python scripts/catalogue/import_catalogue.py data/catalogue/uci-2026-27.json
    python scripts/catalogue/import_catalogue.py data/catalogue/uci-2026-27.json --sql supabase/seed/catalogue.sql

The work happens inside the database function public.import_catalogue(), in a
single transaction. It is idempotent: re-running with unchanged data reports
every course as "unchanged" and creates no duplicates. Changed courses are
updated in place (so reviews stay attached) and a new catalogue version row is
recorded. Courses missing from a department's newest payload become inactive.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from scripts.common.supabase_rpc import call_rpc, write_sql  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("file", type=Path)
    ap.add_argument("--sql", type=Path, help="write SQL to this file instead of calling the API")
    args = ap.parse_args()
    payload = json.loads(args.file.read_text(encoding="utf-8"))
    payload.pop("scraped_at", None)
    if args.sql:
        write_sql("import_catalogue", payload, args.sql)
        print(f"wrote {args.sql}")
        return
    result = call_rpc("import_catalogue", payload)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
