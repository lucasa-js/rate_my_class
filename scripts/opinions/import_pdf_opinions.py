#!/usr/bin/env python3
"""
Extract course opinions from student-compiled PDF documents and load them as
attributed external opinions.

    .venv/bin/python scripts/opinions/import_pdf_opinions.py            # write data/opinions/*.json
    .venv/bin/python scripts/opinions/import_pdf_opinions.py --apply    # also call the API (service-role key)
    .venv/bin/python scripts/opinions/import_pdf_opinions.py --sql supabase/seed/03_external_opinions.sql

What this does and does not do
  * Text is copied verbatim from each document, split at the document's own
    course headings (and, for the Discord document, at its bullet points).
  * Each opinion keeps its source document and position. They are shown on
    course pages in a separate, clearly labelled section.
  * NO ratings are created. Opinions are not reviews and never count toward
    any average, percentage or tag statistic.
  * Professor names and terms are copied as written (often only a surname or
    "F23"); they are not linked to professor records, to avoid false matches.
  * Whether the writer took the course comes only from the document's own
    marking (the CS document colour-codes headings: green = taken, orange =
    hearsay). Where a document has no such marking it is "unknown".
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

import pypdf

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from scripts.common.supabase_rpc import call_rpc, write_sql  # noqa: E402

PDF_DIR = ROOT / "data" / "source_pdfs"
OUT_DIR = ROOT / "data" / "opinions"

KNOWN_DEPTS = r"(?:ICS|I&C SCI|CS|COMPSCI|CompSci|In4matx|IN4MATX|INF|Informatics|SWE|STATS|Stats|Math|MATH)"
HEADING = re.compile(
    rf"^(?P<code>(?:{KNOWN_DEPTS}|[A-Z][A-Za-z]{{1,7}}(?: [A-Z][a-z]{{1,4}})?) ?H?\d+[A-Za-z]*(?:&[A-Z])?)"
    rf"(?: \((?P<title>.+?)\)?)?\s*$"
)
BARE_HEADING = re.compile(rf"^{KNOWN_DEPTS} ?H?\d+[A-Za-z]*(?:&[A-Z])?\s*$")
TERM = re.compile(r"\b(?:(Fall|Winter|Spring|Summer)\s*'?(\d{2,4})|(F|W|S|Su|SS1|SS2)\s?'?(\d{2}))\b")

GREEN = {(0.22, 0.46, 0.11), (0.42, 0.66, 0.31), (0.09, 0.5, 0.22)}
ORANGE = {(0.9, 0.57, 0.22)}


def tidy(text: str) -> str:
    lines = [ln.rstrip() for ln in text.splitlines()]
    out = "\n".join(lines).strip()
    out = re.sub(r"[ \t]+", " ", out)
    out = re.sub(r"\n{3,}", "\n\n", out)
    # Re-join lines broken by the PDF layout, keeping blank-line paragraphs and bullets.
    out = re.sub(r"(?<![\n.:!?])\n(?!\n|[-•●–] )", " ", out)
    return out.strip()


def is_heading(line: str) -> re.Match | None:
    line = line.strip()
    if len(line) > 110:
        return None
    m = HEADING.match(line)
    if not m:
        return None
    # Headings without a parenthesised title must be a known department.
    if not m.group("title") and not BARE_HEADING.match(line):
        return None
    return m


# --------------------------------------------------------------------------- #
# "UCI CS Class Opinions" — one author, sections headed "CS 116", colour-coded.
# --------------------------------------------------------------------------- #
def heading_colours(path: Path) -> dict[str, str]:
    """Map heading text -> 'firsthand' / 'secondhand' / 'unknown' using the fill colour."""
    reader = pypdf.PdfReader(str(path))
    colour = [None]
    runs: list[tuple[tuple, str]] = []

    def before(op, args, cm, tm):
        if op == b"rg":
            colour[0] = tuple(round(float(a), 2) for a in args)

    def text(t, cm, tm, fd, fs):
        if t.strip():
            runs.append((colour[0], t.strip()))

    for page in reader.pages:
        page.extract_text(visitor_operand_before=before, visitor_text=text)

    result: dict[str, str] = {}
    i = 0
    while i < len(runs):
        col, word = runs[i]
        j, words = i, []
        while j < len(runs) and runs[j][0] == col:
            words.append(runs[j][1])
            j += 1
        phrase = " ".join(words)
        for m in re.finditer(r"CS ?\d+[A-Za-z]*", phrase):
            key = m.group(0).upper().replace(" ", "")
            result[key] = "firsthand" if col in GREEN else "secondhand" if col in ORANGE else "unknown"
        i = j
    return result


def parse_cs_document(path: Path) -> list[dict]:
    text = "\n".join(p.extract_text() or "" for p in pypdf.PdfReader(str(path)).pages)
    colours = heading_colours(path)
    sections: list[tuple[str, list[str]]] = []
    for line in text.splitlines():
        if is_heading(line):
            sections.append((line.strip(), []))
        elif sections:
            sections[-1][1].append(line)
    opinions = []
    for code, lines in sections:
        body = tidy("\n".join(lines))
        if not body:
            continue
        key = code.upper().replace(" ", "")
        opinions.append({
            "course_code": code.upper(),
            "professor": None,
            "term": None,
            "experience": colours.get(key, "unknown"),
            "body": body,
        })
    return opinions


# --------------------------------------------------------------------------- #
# "The New UCI ICS Discord Class Opinions" — several authors, bullets per
# professor/term, each usually signed "– Name".
# --------------------------------------------------------------------------- #
def split_head(first_line: str) -> tuple[str | None, str | None]:
    """Best-effort professor/term from the start of a bullet, e.g.
    'Gassko F23: ...', 'S23 Zhang – Coder', 'Ibrahim F23: ...'. Returned as
    written; anything ambiguous is left empty rather than guessed."""
    words = first_line.replace(":", " : ").split()
    prof: str | None = None
    term: str | None = None
    for w in words[:3]:
        w_clean = w.strip(",;")
        if term is None and TERM.fullmatch(w_clean):
            term = w_clean
        elif prof is None and w_clean in known_surnames():
            prof = w_clean
        else:
            break
    return prof, term


_SURNAMES: set[str] | None = None


def known_surnames() -> set[str]:
    """Surnames of instructors in the imported Schedule of Classes data. A word
    is only read as a professor name if it matches one of these."""
    global _SURNAMES
    if _SURNAMES is None:
        path = ROOT / "data" / "offerings" / "uci-offerings.json"
        names = json.loads(path.read_text(encoding="utf-8"))["instructors"] if path.exists() else []
        _SURNAMES = {n["name"].split()[-1] for n in names if n.get("name")}
    return _SURNAMES


def catalogue_keys() -> set[str]:
    """Normalised codes (with student aliases) for every catalogue course."""
    path = ROOT / "data" / "catalogue" / "uci-2026-27.json"
    cat = json.loads(path.read_text(encoding="utf-8"))
    keys: set[str] = set()
    for d in cat["departments"]:
        for c in d["courses"]:
            num = re.sub(r"[^A-Z0-9]", "", c["course_number"].upper())
            for prefix in [d["code"], *d["aliases"]]:
                keys.add(re.sub(r"[^A-Z0-9]", "", prefix.upper()) + num)
    return keys


def parse_discord_document(path: Path) -> list[dict]:
    text = "\n".join(p.extract_text() or "" for p in pypdf.PdfReader(str(path)).pages)
    lines = text.splitlines()
    # Skip the table of contents: the body starts where the first TOC heading repeats.
    first = next(i for i, ln in enumerate(lines) if is_heading(ln))
    first_heading = lines[first].strip()
    body_start = next(i for i in range(first + 1, len(lines)) if lines[i].strip() == first_heading)

    sections: list[tuple[str, list[str]]] = []
    for line in lines[body_start:]:
        m = is_heading(line)
        if m:
            sections.append((m.group("code"), []))
        elif sections:
            sections[-1][1].append(line)

    opinions = []
    for code, sec_lines in sections:
        if sec_lines and len(sec_lines[0].strip()) < 60 and sec_lines[0].strip().endswith(")") and "(" not in sec_lines[0]:
            sec_lines = sec_lines[1:]  # wrapped heading title, e.g. "Science)"
        chunks: list[list[str]] = [[]]
        for ln in sec_lines:
            if ln.lstrip().startswith("●"):
                chunks.append([ln.lstrip()[1:].strip()])
            else:
                chunks[-1].append(ln)
        for chunk in chunks:
            body = tidy("\n".join(chunk))
            if len(body) < 3:
                continue
            prof, term = split_head(chunk[0]) if chunk and chunk[0] else (None, None)
            opinions.append({
                "course_code": code,
                "professor": prof,
                "term": term,
                "experience": "unknown",
                "body": body,
            })
    return opinions


SOURCES = [
    {
        "file": "UCI CS Class Opinions.pdf",
        "parser": parse_cs_document,
        "source": {
            "slug": "uci-cs-class-opinions",
            "name": "“UCI CS Class Opinions” (student-written document)",
            "description": (
                "Informal notes by one UCI CS graduate (spring 2023), written to help a first-year student plan a schedule. "
                "The author marks which courses they took themselves; the rest is labelled hearsay. "
                "Opinions may be out of date."
            ),
        },
    },
    {
        "file": "The New UCI ICS Discord Class Opinions.pdf",
        "parser": parse_discord_document,
        "source": {
            "slug": "uci-ics-discord-class-opinions",
            "name": "“The New UCI ICS Discord Class Opinions” (community document, started 2025)",
            "description": (
                "A shared document compiled by members of the UCI ICS Discord community. Entries are signed with the "
                "contributors' Discord names and usually note the professor and term as written by the contributor."
            ),
        },
    },
]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apply", action="store_true", help="import into Supabase using SUPABASE_SERVICE_ROLE_KEY")
    ap.add_argument("--sql", type=Path, help="write one SQL file for the Supabase SQL editor")
    args = ap.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    payloads = []
    for spec in SOURCES:
        path = PDF_DIR / spec["file"]
        if not path.exists():
            print(f"skip: {path} not found", file=sys.stderr)
            continue
        parsed = spec["parser"](path)
        keys = catalogue_keys()
        # Only opinions about a course in the catalogue are imported; group
        # headings ("CS 11X") and courses outside the four departments are skipped.
        opinions = [o for o in parsed if re.sub(r"[^A-Z0-9]", "", o["course_code"].upper()) in keys]
        skipped = sorted({o["course_code"] for o in parsed} - {o["course_code"] for o in opinions})
        print(f"{spec['file']}: skipped {len(parsed) - len(opinions)} entries for {', '.join(skipped)}", file=sys.stderr)
        for i, op in enumerate(opinions, start=1):
            op["position"] = i
        payload = {"source": {**spec["source"], "file_name": spec["file"]}, "opinions": opinions}
        out = OUT_DIR / f"{spec['source']['slug']}.json"
        out.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"{spec['file']}: {len(opinions)} opinions -> {out}", file=sys.stderr)
        payloads.append(payload)

    if args.sql:
        parts = []
        for p in payloads:
            tmp = args.sql.with_suffix(f".{p['source']['slug']}.tmp")
            write_sql("import_external_opinions", p, tmp)
            parts.append(tmp.read_text(encoding="utf-8"))
            tmp.unlink()
        args.sql.parent.mkdir(parents=True, exist_ok=True)
        args.sql.write_text("\n".join(parts), encoding="utf-8")
        print(f"wrote {args.sql}", file=sys.stderr)
    if args.apply:
        for p in payloads:
            print(json.dumps(call_rpc("import_external_opinions", p), indent=2))


if __name__ == "__main__":
    main()
