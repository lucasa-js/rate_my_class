#!/usr/bin/env python3
"""Load data/offerings/*.json into Supabase via public.import_offerings().

    python scripts/offerings/import_offerings.py data/offerings/uci-offerings.json
    python scripts/offerings/import_offerings.py data/offerings/uci-offerings.json --sql supabase/seed/offerings.sql
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from scripts.common.supabase_rpc import call_rpc, write_sql  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("file", type=Path)
    ap.add_argument("--sql", type=Path)
    args = ap.parse_args()
    payload = json.loads(args.file.read_text(encoding="utf-8"))
    if args.sql:
        write_sql("import_offerings", payload, args.sql)
        print(f"wrote {args.sql}")
        return
    print(json.dumps(call_rpc("import_offerings", payload), indent=2))


if __name__ == "__main__":
    main()
