#!/usr/bin/env python3
"""
Scrape UCI General Catalogue course pages into a normalised JSON file.

Usage:
    python scripts/catalogue/scrape_catalogue.py                 # fetch live pages
    python scripts/catalogue/scrape_catalogue.py --cache data/raw  # reuse saved HTML
    python scripts/catalogue/scrape_catalogue.py --year 2027-28 --out data/catalogue/uci-2027-28.json

Output: data/catalogue/uci-<year>.json, consumed by import_catalogue.py.

The scraper reads the structured "courseblock" HTML on catalogue.uci.edu
rather than the full PDF. Every field comes directly from the page; nothing is
inferred except course level (from the course number, following UCI's
numbering convention: 1-99 lower division, 100-199 upper division, 200+
graduate) and the parsed prerequisite tree, which preserves the catalogue's
AND / OR grouping exactly as written.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote

import requests
from bs4 import BeautifulSoup, NavigableString, Tag

ROOT = Path(__file__).resolve().parents[2]
BASE = "https://catalogue.uci.edu"
USER_AGENT = "RateMyCourse-catalogue-importer/1.0 (student project; respects robots.txt)"

# Departments in scope. `aliases` are common student abbreviations used by search.
DEPARTMENTS: list[dict[str, Any]] = [
    {"slug": "i_c_sci", "code": "I&C SCI", "name": "Information and Computer Science", "aliases": ["ICS"]},
    {"slug": "compsci", "code": "COMPSCI", "name": "Computer Science", "aliases": ["CS"]},
    {"slug": "in4matx", "code": "IN4MATX", "name": "Informatics", "aliases": ["INF", "INFX", "INFORMATICS"]},
    {"slug": "swe", "code": "SWE", "name": "Software Engineering", "aliases": ["SE"]},
]

UNIVERSITY = {
    "slug": "uci",
    "name": "University of California, Irvine",
    "short_name": "UCI",
    "email_domains": ["uci.edu"],
    "website_url": "https://uci.edu",
}

GRADE_RE = re.compile(r"with a minimum grade of ([A-F][+-]?|Pass)", re.I)


def clean(text: str | None) -> str | None:
    if text is None:
        return None
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"\s+([.,;:)])", r"\1", text)
    text = re.sub(r"\(\s+", "(", text)
    return text or None


def strip_label(span: Tag | None, label: str | None = None) -> str | None:
    """Return a detail span's text without its leading label ("Prerequisite:")."""
    if span is None:
        return None
    text = clean(span.get_text(" ", strip=True)) or ""
    lab = span.select_one(".label")
    if lab is not None:
        lab_text = clean(lab.get_text(" ", strip=True)) or ""
        if text.startswith(lab_text):
            text = text[len(lab_text):]
    elif label and text.lower().startswith(label.lower()):
        text = text[len(label):]
    return clean(text.lstrip(": ").rstrip())


def level_for(number: str) -> str:
    digits = re.sub(r"[^0-9]", "", number)
    n = int(digits) if digits else 0
    if n >= 200:
        return "graduate"
    if n >= 100:
        return "upper_division"
    return "lower_division"


def parse_units(text: str) -> tuple[float | None, float | None]:
    m = re.search(r"([0-9.]+)(?:\s*-\s*([0-9.]+))?\s*Units?", text or "", re.I)
    if not m:
        return None, None
    lo = float(m.group(1))
    hi = float(m.group(2)) if m.group(2) else lo
    return lo, hi


# --------------------------------------------------------------------------- #
# Prerequisite parsing
# --------------------------------------------------------------------------- #
@dataclass
class Tok:
    kind: str  # 'course' | 'and' | 'or' | 'lp' | 'rp' | 'text'
    value: str = ""
    note: str | None = None  # e.g. "may be taken concurrently"


def tokenize_requirement(nodes: list[Any]) -> list[Tok]:
    """Turn the children of a prerequisite span into tokens. Course links
    become 'course' tokens; connectives and parentheses in the surrounding
    text become operators; anything else is kept as free text."""
    toks: list[Tok] = []
    for node in nodes:
        if isinstance(node, Tag) and node.name == "a" and "code" in (node.get("class") or []):
            toks.append(Tok("course", clean(node.get_text(" ", strip=True)) or ""))
            continue
        text = node if isinstance(node, NavigableString) else node.get_text(" ", strip=True)
        for part in re.split(r"(\(|\)|\band\b|\bor\b)", str(text)):
            part = part.strip()
            if not part:
                continue
            if part == "(":
                toks.append(Tok("lp"))
            elif part == ")":
                toks.append(Tok("rp"))
            elif part.lower() == "and":
                toks.append(Tok("and"))
            elif part.lower() == "or":
                toks.append(Tok("or"))
            else:
                toks.append(Tok("text", part))
    return merge_prose(attach_annotations(promote_plain_codes(toks)))


def attach_annotations(toks: list[Tok]) -> list[Tok]:
    """'COMPSCI 238 (may be taken concurrently)' -> course token with a note."""
    out: list[Tok] = []
    i = 0
    while i < len(toks):
        tok = toks[i]
        if (
            tok.kind == "course"
            and i + 3 < len(toks) + 0
            and toks[i + 1].kind == "lp"
            and toks[i + 2].kind == "text"
            and toks[i + 3].kind == "rp"
        ):
            out.append(Tok("course", tok.value, toks[i + 2].value))
            i += 4
            continue
        out.append(tok)
        i += 1
    return out


PLAIN_CODE_RE = re.compile(
    r"^(?P<code>[A-Z][A-Z0-9&]*(?: [A-Z&]+)* [A-Z]?\d+[A-Z]*)(?P<rest>\s+with a minimum grade of .*)?[.;,]?$"
)


def promote_plain_codes(toks: list[Tok]) -> list[Tok]:
    """Some codes appear as plain text instead of links (e.g. "CSE 46")."""
    out: list[Tok] = []
    for tok in toks:
        m = PLAIN_CODE_RE.match(tok.value.strip()) if tok.kind == "text" else None
        if m:
            out.append(Tok("course", m.group("code")))
            if m.group("rest"):
                out.append(Tok("text", m.group("rest").strip()))
        else:
            out.append(tok)
    return out


def merge_prose(toks: list[Tok]) -> list[Tok]:
    """Re-join prose that was split on a connective, e.g. "linear algebra and
    probability": text OP text becomes a single text atom."""
    out: list[Tok] = []
    i = 0
    while i < len(toks):
        tok = toks[i]
        if (
            tok.kind in ("and", "or")
            and out
            and out[-1].kind == "text"
            and not out[-1].value.lower().startswith("with a minimum")
            and i + 1 < len(toks)
            and toks[i + 1].kind == "text"
        ):
            out[-1] = Tok("text", f"{out[-1].value} {tok.kind} {toks[i + 1].value}")
            i += 2
            continue
        out.append(tok)
        i += 1
    return out


class ReqParser:
    """Recursive-descent parser: expr := term ((and|or) term)*, term := '(' expr ')' | atom.
    Mixed operators at one level (rare, never in the current catalogue) are
    grouped left to right so no requirement is dropped."""

    def __init__(self, toks: list[Tok]):
        self.toks = toks
        self.i = 0

    def peek(self) -> Tok | None:
        return self.toks[self.i] if self.i < len(self.toks) else None

    def next(self) -> Tok:
        tok = self.toks[self.i]
        self.i += 1
        return tok

    def parse(self) -> dict | None:
        node = self.expr()
        # Any leftover tokens (e.g. unbalanced parentheses) become trailing text.
        symbols = {"lp": "(", "rp": ")", "and": "and", "or": "or"}
        rest = " ".join(t.value or symbols.get(t.kind, "") for t in self.toks[self.i:]).strip(" .")
        if rest and node is not None:
            node = {"and": [node, {"text": rest}]}
        return node

    def expr(self) -> dict | None:
        items: list[dict] = []
        op: str | None = None
        first = self.term()
        if first is not None:
            items.append(first)
        while (tok := self.peek()) is not None and tok.kind in ("and", "or"):
            self.next()
            nxt = self.term()
            if nxt is None:
                continue
            if op is None or op == tok.kind:
                op = tok.kind
                items.append(nxt)
            else:
                items = [{op: items}, nxt]
                op = tok.kind
        if not items:
            return None
        if len(items) == 1:
            return items[0]
        return {op or "and": items}

    def term(self) -> dict | None:
        tok = self.peek()
        if tok is None:
            return None
        if tok.kind == "lp":
            self.next()
            node = self.expr()
            if (t := self.peek()) is not None and t.kind == "rp":
                self.next()
            node = self.attach_trailing_text(node)
            return node
        if tok.kind == "course":
            self.next()
            node: dict = {"course": tok.value}
            if tok.note:
                node["note"] = tok.note
            return self.attach_trailing_text(node)
        if tok.kind == "text":
            self.next()
            text = tok.value.strip(" .;,")
            # Text can continue across 'or'/'and' inside phrases like
            # "AP Calculus BC with a minimum score of 4"; keep it as one atom.
            return {"text": text} if text else self.term()
        if tok.kind == "rp":
            return None
        self.next()
        return self.term()

    def attach_trailing_text(self, node: dict | None) -> dict | None:
        tok = self.peek()
        if node is None or tok is None or tok.kind != "text":
            return node
        text = tok.value
        grade = GRADE_RE.search(text)
        if grade and text.strip().lower().startswith("with a minimum grade"):
            self.next()
            if "course" in node:
                node["min_grade"] = grade.group(1).upper()
            else:
                node["min_grade"] = grade.group(1).upper()  # applies to the whole group
            remainder = text[grade.end():].strip(" .;,")
            if remainder:
                self.toks.insert(self.i, Tok("text", remainder))
        elif text.strip(" .;,") == "":
            self.next()
        return node


def split_recommended(span: Tag) -> tuple[list[Any], list[Any]]:
    """Split a prerequisite span's children at 'Recommended:'."""
    required: list[Any] = []
    recommended: list[Any] = []
    target = required
    for child in span.children:
        if isinstance(child, Tag) and "label" in (child.get("class") or []):
            continue
        if isinstance(child, NavigableString) and "Recommended:" in child:
            before, after = str(child).split("Recommended:", 1)
            if before.strip():
                required.append(NavigableString(before))
            target = recommended
            if after.strip():
                recommended.append(NavigableString(after))
            continue
        target.append(child)
    return required, recommended


def flatten_courses(tree: dict | None, inherited_grade: str | None = None) -> list[dict]:
    out: list[dict] = []
    if not tree:
        return out
    grade = tree.get("min_grade") or inherited_grade
    if "course" in tree:
        out.append({"code": tree["course"], "min_grade": tree.get("min_grade") or inherited_grade})
    for key in ("and", "or"):
        for child in tree.get(key, []):
            out.extend(flatten_courses(child, grade if "course" not in tree else None))
    return out


def parse_prerequisites(span: Tag | None) -> tuple[str | None, dict | None, list[dict]]:
    if span is None:
        return None, None, []
    text = strip_label(span, "Prerequisite")
    required_nodes, recommended_nodes = split_recommended(span)
    tree = ReqParser(tokenize_requirement(required_nodes)).parse()
    recommended_tree = ReqParser(tokenize_requirement(recommended_nodes)).parse() if recommended_nodes else None
    requirements = [
        {"code": c["code"], "kind": "prerequisite", "min_grade": c["min_grade"]} for c in flatten_courses(tree)
    ]
    requirements += [
        {"code": c["code"], "kind": "recommended", "min_grade": c["min_grade"]}
        for c in flatten_courses(recommended_tree)
    ]
    if recommended_tree is not None:
        tree = {"required": tree, "recommended": recommended_tree}
    elif tree is not None:
        tree = {"required": tree}
    return text, tree, requirements


def codes_in(span: Tag | None) -> list[str]:
    if span is None:
        return []
    return [clean(a.get_text(" ", strip=True)) or "" for a in span.select("a.code")]


# --------------------------------------------------------------------------- #
# Course blocks
# --------------------------------------------------------------------------- #
def parse_block(block: Tag, dept: dict, page_url: str) -> dict:
    code_text = clean(block.select_one(".detail-code").get_text(" ", strip=True)).rstrip(".")
    number = code_text.split(" ")[-1]
    dept_code = code_text[: -len(number)].strip()
    if dept_code != dept["code"]:
        raise ValueError(f"Unexpected department {dept_code!r} on {dept['code']} page")
    title = clean(block.select_one(".detail-title").get_text(" ", strip=True)).rstrip(".")
    units_min, units_max = parse_units(block.select_one(".detail-hours_html").get_text(" ", strip=True))
    desc_el = block.select_one(".courseblockextra")
    description = clean(desc_el.get_text(" ", strip=True)) if desc_el else None

    def span(name: str) -> Tag | None:
        return block.select_one(f"span.detail-{name}")

    prereq_text, prereq_tree, requirements = parse_prerequisites(span("prereqs"))
    coreq_span = span("coreqs")
    concurrent_span = span("concurrent")
    for code in codes_in(coreq_span):
        requirements.append({"code": code, "kind": "corequisite", "min_grade": None})
    for code in codes_in(concurrent_span):
        requirements.append({"code": code, "kind": "concurrent", "min_grade": None})

    same_as_span = span("same_as")
    ge = span("gened")
    return {
        "course_number": number,
        "title": title,
        "description": description,
        "units_min": units_min,
        "units_max": units_max,
        "level": level_for(number),
        "prerequisite_text": prereq_text,
        "prerequisite_tree": prereq_tree,
        "corequisite_text": strip_label(coreq_span, "Corequisite"),
        "concurrent_text": strip_label(concurrent_span, "Concurrent"),
        "restrictions": strip_label(span("restrictions"), "Restrictions"),
        "same_as": codes_in(same_as_span),
        "same_as_text": strip_label(same_as_span, "Same as"),
        "overlaps_text": clean(span("overlaps_with").get_text(" ", strip=True)) if span("overlaps_with") else None,
        "repeatability": strip_label(span("repeatability"), "Repeatability"),
        "grading_option": strip_label(span("grading_option"), "Grading Option"),
        "ge_text": clean(ge.get_text(" ", strip=True)).strip("()") if ge else None,
        # Official per-course catalogue link (the catalogue's own course search).
        "catalogue_url": f"{BASE}/search/?P={quote(code_text)}",
        "requirements": requirements,
    }


def fetch(url: str, cache_dir: Path | None, slug: str) -> str:
    if cache_dir is not None:
        cached = cache_dir / f"{slug}.html"
        if cached.exists():
            return cached.read_text(encoding="utf-8")
    resp = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=30)
    resp.raise_for_status()
    if cache_dir is not None:
        cache_dir.mkdir(parents=True, exist_ok=True)
        (cache_dir / f"{slug}.html").write_text(resp.text, encoding="utf-8")
    time.sleep(1.0)  # be polite
    return resp.text


def scrape(year: str, cache_dir: Path | None) -> dict:
    departments = []
    for dept in DEPARTMENTS:
        url = f"{BASE}/allcourses/{dept['slug']}/"
        html = fetch(url, cache_dir, dept["slug"])
        soup = BeautifulSoup(html, "html.parser")
        courses = [parse_block(b, dept, url) for b in soup.select(".courseblock")]
        seen: set[str] = set()
        unique = []
        for c in courses:
            if c["course_number"] in seen:
                print(f"warning: duplicate {dept['code']} {c['course_number']} skipped", file=sys.stderr)
                continue
            seen.add(c["course_number"])
            unique.append(c)
        departments.append({
            "code": dept["code"],
            "name": dept["name"],
            "aliases": dept["aliases"],
            "catalogue_url": url,
            "courses": unique,
        })
        print(f"{dept['code']}: {len(unique)} courses", file=sys.stderr)
    return {
        "university": UNIVERSITY,
        "catalogue_year": year,
        "source": f"{BASE}/allcourses/",
        "scraped_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "departments": departments,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--year", default="2026-27", help="catalogue year label, e.g. 2026-27")
    ap.add_argument("--cache", type=Path, help="directory for cached HTML (read if present, written otherwise)")
    ap.add_argument("--out", type=Path, help="output JSON path")
    args = ap.parse_args()
    if not re.fullmatch(r"\d{4}-\d{2}", args.year):
        ap.error("--year must look like 2026-27")
    data = scrape(args.year, args.cache)
    out = args.out or ROOT / "data" / "catalogue" / f"uci-{args.year}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    total = sum(len(d["courses"]) for d in data["departments"])
    print(f"wrote {total} courses to {out}", file=sys.stderr)


if __name__ == "__main__":
    main()
