#!/usr/bin/env python3
"""
Collect historical teaching data (which instructor taught which course in
which term) for every course in a scraped catalogue file.

Source: Anteater API (https://docs.icssc.club/docs/developer/anteaterapi), a
public API run by ICS Student Council that republishes UCI's official
Schedule of Classes (WebSoc) history and the UCI directory. It is used
because WebSoc itself only serves one term per query and has no stable
historical export. Known limitations:

  * Only instructors the API could match to a UCInetID are included; TAs,
    visiting lecturers and "STAFF" placeholders may be missing. Students can
    request missing professors from the app, and admins can add them.
  * Summer sessions (Summer1, Summer2, Summer10wk, SummerCOM) are all stored
    as the "summer" quarter.
  * Instructor email addresses returned by the API are deliberately dropped.

Usage:
    python scripts/offerings/fetch_offerings.py data/catalogue/uci-2026-27.json
    python scripts/offerings/import_offerings.py data/offerings/uci-offerings.json [--sql out.sql]
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
from pathlib import Path
from urllib.parse import quote

import requests

ROOT = Path(__file__).resolve().parents[2]
API = "https://anteaterapi.com/v2/rest"
USER_AGENT = "RateMyCourse-offerings-importer/1.0 (student project)"
BATCH = 40


def get(path: str) -> list | dict:
    for attempt in range(4):
        resp = requests.get(f"{API}{path}", headers={"User-Agent": USER_AGENT}, timeout=60)
        if resp.status_code == 429:
            time.sleep(10 * (attempt + 1))
            continue
        resp.raise_for_status()
        body = resp.json()
        if not body.get("ok"):
            raise RuntimeError(f"API error for {path}: {body}")
        time.sleep(0.4)
        return body["data"]
    raise RuntimeError(f"rate limited on {path}")


def parse_term(raw: str) -> dict | None:
    m = re.fullmatch(r"(\d{4}) (Fall|Winter|Spring|Summer\w*)", raw.strip())
    if not m:
        return None
    season = m.group(2).lower()
    quarter = "summer" if season.startswith("summer") else season
    return {"year": int(m.group(1)), "quarter": quarter}


def api_id(dept_code: str, number: str) -> str:
    return f"{dept_code.replace(' ', '')}{number}"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("catalogue", type=Path)
    ap.add_argument("--out", type=Path, default=ROOT / "data" / "offerings" / "uci-offerings.json")
    args = ap.parse_args()

    catalogue = json.loads(args.catalogue.read_text(encoding="utf-8"))
    codes: dict[str, str] = {}  # api id -> official code
    for dept in catalogue["departments"]:
        for course in dept["courses"]:
            codes[api_id(dept["code"], course["course_number"])] = f"{dept['code']} {course['course_number']}"

    instructor_ids: set[str] = set()
    ids = sorted(codes)
    for i in range(0, len(ids), BATCH):
        chunk = ids[i : i + BATCH]
        data = get("/courses/batch?ids=" + ",".join(quote(x, safe="") for x in chunk))
        for course in data:
            for ins in course.get("instructors") or []:
                if ins.get("ucinetid") and ins["ucinetid"] != "student":
                    instructor_ids.add(ins["ucinetid"])
        print(f"courses {min(i + BATCH, len(ids))}/{len(ids)}; instructors so far {len(instructor_ids)}", file=sys.stderr)

    instructors = []
    uids = sorted(instructor_ids)
    for i in range(0, len(uids), BATCH):
        chunk = uids[i : i + BATCH]
        data = get("/instructors/batch?ucinetids=" + ",".join(quote(x, safe="") for x in chunk))
        for ins in data:
            courses = []
            for c in ins.get("courses") or []:
                code = codes.get(c["id"])
                if not code:
                    continue  # course outside the imported departments
                terms = [t for t in (parse_term(x) for x in c.get("terms") or []) if t]
                unique_terms = sorted({(t["year"], t["quarter"]) for t in terms})
                courses.append({"code": code, "terms": [{"year": y, "quarter": q} for y, q in unique_terms]})
            if not courses:
                continue
            instructors.append({
                "external_id": ins["ucinetid"],
                "name": ins["name"],
                "title": ins.get("title") or None,
                "department": ins.get("department") or None,
                "name_variants": ins.get("shortenedNames") or [],
                "courses": courses,
            })
        print(f"instructors {min(i + BATCH, len(uids))}/{len(uids)}", file=sys.stderr)

    payload = {
        "university_slug": catalogue["university"]["slug"],
        "catalogue_year": catalogue["catalogue_year"],
        "source": "Anteater API (UCI Schedule of Classes history)",
        "instructors": instructors,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    offerings = sum(len(c["terms"]) for i in instructors for c in i["courses"])
    print(f"wrote {len(instructors)} instructors / {offerings} offerings to {args.out}", file=sys.stderr)


if __name__ == "__main__":
    main()
