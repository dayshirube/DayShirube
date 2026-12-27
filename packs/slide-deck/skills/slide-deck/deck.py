#!/usr/bin/env python3
"""Helper for the slide-deck pack: list, check, build (.pptx) and render thumbnails.
Run it as `python3 tools/tasks.py slides ...` (packs/slide-deck/server.py passes the workspace in BRIDGE_HOME).

Usage:
  tasks.py slides list
  tasks.py slides path <id>              # where the record JSON lives
  tasks.py slides page <id> <page>       # print one page (the id of a page, or its number)
  tasks.py slides page <id> <page> --set '{"message": "...", "body.items.1.text": "..."}'
                                         # change only these fields of the page; null removes one, "-" reads the JSON from stdin
  tasks.py slides material <id> [word ...]   # read deck.sources at once: numbered lines with numbers, or with the words
  tasks.py slides check <id>             # validate, compare the numbers with their origin (refs), refresh the index
  tasks.py slides review <id>            # read-only preflight, story and handoff
  tasks.py slides build <id> [--out P]   # write the .pptx (needs Node.js; the first run downloads from registry.npmjs.org)
  tasks.py slides build <id> --app keynote|google|powerpoint   # extra copy "<title>（Keynote用）.pptx" etc. in that app's font
  tasks.py slides thumbs <id> [N ...]    # PNGs for the screen, drawn by Chrome or Edge
  tasks.py slides icons <word> [...]     # find Lucide icon names (English words: growth, users, shield ...)
  tasks.py slides photos <words> [--n 12]   # search Wikimedia Commons; prints the candidates and a numbered contact sheet
  tasks.py slides brand import|set|list|show ...   # company look from a template (see brand.py)
  tasks.py slides photo <id> <File:...|local file> [--name N]
                                         # save a photo for the deck into media/<id>/ and print the path to use
Photos from Commons are limited to public domain, CC0, CC BY and CC BY-SA; the credit is kept next to the
file and printed in the slide footer automatically.
Network: commons.wikimedia.org, upload.wikimedia.org, thumb.wikimedia.org.
"""
import copy
import datetime as dt
import hashlib
import html
import json
import math
import time
import urllib.parse
import urllib.request
import os
import re
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.append(str(HERE.parents[3] / "tools"))   # doc_text, codenotes

import page_history
import proof

WS = Path(os.environ.get("BRIDGE_HOME") or Path.cwd())
FILES = WS / "data" / "slide-deck"         # media/ and brands/: the person's pictures, backed up with data/
STORE = WS / "data" / "pack-store" / "slide-deck" / "group-decks"
CACHE = WS / ".bridge" / "slide-deck"        # node_modules/ and thumbs/: can be made again
MEDIA = FILES / "media"
KINDS = {"title", "section", "agenda", "summary", "bullets", "two", "stats", "flow", "chart", "matrix", "timeline",
         "table", "cards", "quote", "image", "closing", "panels", "tree", "causal", "options", "sensitivity", "gates"}
PANEL_KINDS = {"chart", "table", "matrix", "timeline", "bullets", "stats", "text"}
APPS = {"powerpoint": "（PowerPoint用）", "keynote": "（Keynote用）", "google": "（Google用）"}   # where the deck is shown
DENSITIES = {"present", "read"}           # present: one point per slide, big exhibit / read: 2-4 exhibits, small text
LAYOUTS = {"fit", "fill", "half", "full"}
DEPS = HERE / "export-deps"               # package.json and lock file: exact versions with checksums
NODE_MIN = (20, 9, 0)
COMMONS = "https://commons.wikimedia.org/w/api.php"
UA = {"User-Agent": "slide-deck/0.3 (DayShirube pack; local use)"}
OK_LICENSE = re.compile(r"^(public domain|pd\b|cc0|cc by(-sa)? \d)", re.I)
CHARTS = {"column", "stacked", "bar", "line", "waterfall"}
TEXT_ONLY = {"bullets", "summary", "two", "closing"}
DESIGNS = {"clean", "night", "warm", "forest"}
KEY_RE = re.compile(r"^[a-z0-9_-]{1,40}$")


def now() -> str:
    return dt.datetime.now().astimezone().isoformat(timespec="seconds")


def rec_path(key: str) -> Path:
    if not KEY_RE.fullmatch(key):
        sys.exit(f"bad deck id: {key} (a-z 0-9 - _ , up to 40)")
    return STORE / f"{key}.json"


def load(key: str) -> dict:
    p = rec_path(key)
    if not p.exists():
        sys.exit(f"no deck: {p}")
    return json.loads(p.read_text(encoding="utf-8"))


def save(key: str, rec: dict) -> None:
    p = rec_path(key)
    p.parent.mkdir(parents=True, exist_ok=True)
    body = json.dumps(rec, ensure_ascii=False, indent=1) + "\n"
    if len(body.encode()) > 256 * 1024:
        sys.exit("record is over 256KB; split the deck")
    fd, tmp = tempfile.mkstemp(dir=p.parent, suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(body)
    os.replace(tmp, p)


def media_path(p: str) -> Path:
    """Records keep photos as media/<deck>/x.jpg (under data/slide-deck/); absolute paths are used as they are."""
    return Path(p).expanduser() if Path(p).expanduser().is_absolute() else FILES / p


def walk(node, keys: set):
    """Every string value under the given keys, anywhere in a slide."""
    if isinstance(node, list):
        for x in node:
            yield from walk(x, keys)
    elif isinstance(node, dict):
        for k, v in node.items():
            if k in keys and isinstance(v, str) and v:
                yield v
            else:
                yield from walk(v, keys)


def icon_names() -> set:
    d = CACHE / "node_modules" / "lucide-static" / "icons"
    return {p.stem for p in d.glob("*.svg")} if d.exists() else set()


def has_body(s: dict) -> bool:
    return any(v not in (None, "", [], {}) for v in (s.get("body") or {}).values())


def refresh_index(rec: dict) -> None:
    d = rec["deck"]
    slides = d.get("slides") or []
    status = "built" if d.get("built") else ("draft" if any(has_body(s) for s in slides) else "outline")
    rec["v"] = 1
    rec["index"] = {"title": d.get("title", ""), "status": status, "count": len(slides),
                    "due": d.get("due", ""), "design": d.get("design", "clean"), "updated": d.get("updated", "")}


def problems(rec: dict, *, draft: bool = False) -> list[str]:
    out = []
    d = rec.get("deck")
    if not isinstance(d, dict):
        return ["deck is missing"]
    if not d.get("title"):
        out.append("deck.title is empty")
    if d.get("design", "clean") not in DESIGNS:
        out.append(f"deck.design must be one of {sorted(DESIGNS)}")
    if d.get("app", "powerpoint") not in APPS:
        out.append(f"deck.app must be one of {sorted(APPS)}")
    if d.get("density", "present") not in DENSITIES:
        out.append(f"deck.density must be one of {sorted(DENSITIES)}")
    if d.get("brand") and not (STORE.parent / "group-brands" / f"{d['brand']}.json").exists():
        out.append(f"deck.brand '{d['brand']}' does not exist (slides brand list)")
    if not draft and not d.get("slides"):
        out.append("deck has no slides")
    ids = set()
    for i, s in enumerate(d.get("slides") or [], 1):
        where = f"slide {i}"
        if not s.get("id"):
            out.append(f"{where}: id is empty")
        elif s["id"] in ids:
            out.append(f"{where}: duplicate id {s['id']}")
        ids.add(s.get("id"))
        if s.get("kind") not in KINDS:
            out.append(f"{where}: kind must be one of {sorted(KINDS)}")
        if not (s.get("title") or s.get("message")):
            out.append(f"{where}: title and message are both empty")
        if s.get("body") is not None and not isinstance(s["body"], dict):
            out.append(f"{where}: body must be an object")
            continue
        for img in walk(s.get("body") or {}, {"image", "path"}):
            if not media_path(img).exists():
                out.append(f"{where}: image not found: {img}")
        names = icon_names()
        for ic in walk(s.get("body") or {}, {"icon"}):
            if names and ic not in names:
                out.append(f"{where}: unknown icon '{ic}' (find one with: slides icons <word>)")
        if s.get("kind") == "image" and (s.get("body") or {}).get("layout", "fit") not in LAYOUTS:
            out.append(f"{where}: image layout must be one of {sorted(LAYOUTS)}")
        refs = s.get("refs")
        if refs is not None and not (isinstance(refs, list) and all(isinstance(r, dict) and (r.get("text") or r.get("at")) for r in refs)):
            out.append(f"{where}: refs must be a list of objects with text or at")
        for c in s.get("comments") or []:
            if not c.get("id") or not isinstance(c.get("text"), str):
                out.append(f"{where}: comment needs id and text")
        b = s.get("body") or {}
        if draft and not has_body(s):
            continue  # A headline-only outline can include any kind.
        out += exhibit_problems(where, s.get("kind"), b)
        if s.get("kind") == "panels":
            ps = b.get("panels") or []
            if not isinstance(ps, list):
                out.append(f"{where}: panels must be a list")
                continue
            if not 1 <= len(ps) <= 4:
                out.append(f"{where}: panels needs 1 to 4 panels")
            for j, p in enumerate(ps, 1):
                if not isinstance(p, dict) or p.get("kind") not in PANEL_KINDS:
                    out.append(f"{where} panel {j}: kind must be one of {sorted(PANEL_KINDS)}")
                else:
                    out += exhibit_problems(f"{where} panel {j}", p["kind"], p.get("body") or {}, panel=True)
    from story import check_story
    return out + check_story(d, draft)


def exhibit_problems(where: str, kind, b: dict, *, panel: bool = False) -> list[str]:
    if not isinstance(b, dict):
        return [f"{where}: body must be an object"]
    out = []
    if kind in {"tree", "causal", "options", "sensitivity", "gates"}:
        from diagram_checks import check_diagram
        return [f"{where}: {err}" for err in check_diagram(kind, b)]
    # Keep these limits aligned with the renderer. Never silently drop a decision or a figure.
    limits = {"stats": 3 if panel else 4, "flow": 6, "cards": 6, "closing": 5}
    if kind in limits or kind in {"bullets", "summary"}:
        field = "steps" if kind == "flow" else "items"
        items = b.get(field)
        if not isinstance(items, list) or not items:
            out.append(f"{where}: {kind} needs a non-empty {field} list")
        elif kind in limits and len(items) > limits[kind]:
            out.append(f"{where}: {kind} has {len(items)} {field}, max {limits[kind]}; split it to keep all content")
    if kind == "summary" and "focus" in b:
        from diagram_checks import label
        focus, items = b["focus"], b.get("items")
        if (not isinstance(focus, dict) or not all(label(focus.get(k)) and "\n" not in focus[k]
                                                  for k in ("label", "value", "caption"))
                or not isinstance(items, list) or not 2 <= len(items) <= 3
                or not all(isinstance(item, dict) and label(item.get("head")) and "\n" not in item["head"]
                           and label(item.get("text")) for item in items)):
            out.append(f"{where}: summary focus needs label/value/caption and 2–3 head/text pairs")
    if kind == "flow" and "measures" in b:
        measures = b["measures"]
        if not isinstance(measures, list) or not 2 <= len(measures) <= 3:
            out.append(f"{where}: flow needs 2 or 3 measures when using the measurement row")
        elif any(not isinstance(m, dict) or not all(isinstance(m.get(k), str) and m[k].strip()
                 for k in ("label", "value")) for m in measures):
            out.append(f"{where}: each measure needs a label and a value with units")
    if kind == "image" and not (b.get("image") or b.get("path")):
        out.append(f"{where}: image needs a file")
    if kind in {"timeline", "two", "matrix", "text"} and not b:
        out.append(f"{where}: {kind} needs a body")
    if kind == "chart":
        if b.get("type", "column") not in CHARTS:
            out.append(f"{where}: chart type must be one of {sorted(CHARTS)}")
        if not isinstance(b.get("categories", []), list):
            return [f"{where}: chart categories must be a list"]
        n = len(b.get("categories") or [])
        series = b.get("series") or ([{"values": b["values"]}] if "values" in b else [])
        if not n or not series:
            out.append(f"{where}: chart needs categories and values (or series)")
        if not isinstance(series, list):
            return [f"{where}: chart series must be a list"]
        if len(series) > 1 and (b.get("type") == "waterfall" or (b.get("type") == "bar" and not b.get("editable"))):
            out.append(f"{where}: {b['type']} renders only the first series in previews; use column or split it")
        for sr in series:
            if not isinstance(sr, dict) or not isinstance(sr.get("values"), list):
                out.append(f"{where}: each series needs a values list")
            elif len(sr["values"]) != n:
                out.append(f"{where}: series '{sr.get('name', '')}' has {len(sr.get('values') or [])} values for {n} categories")
            elif any(type(v) not in (float, int) or (isinstance(v, float) and not math.isfinite(v)) for v in sr["values"]):
                out.append(f"{where}: chart values must be finite numbers; do not replace unknown values with zero")
        if any(not isinstance(b.get(flag, False), bool) for flag in ("netChange", "forecast")):
            out.append(f"{where}: netChange and forecast must be true or false")
        if b.get("netChange") or b.get("forecast"):
            if b.get("type") != "waterfall" or panel:
                out.append(f"{where}: netChange and forecast require a full waterfall slide")
            elif n < 3 or "totals" in b or "series" in b or not isinstance(b.get("values"), list):
                out.append(f"{where}: use values [start, changes..., end] without custom totals or series")
            elif not isinstance(b.get("unit"), str) or not b["unit"].strip():
                out.append(f"{where}: set a unit for the change")
            elif not out:
                values = b["values"]
                expected = math.fsum(values[:-1])
                if not math.isclose(expected, values[-1], rel_tol=0, abs_tol=1e-9):
                    out.append(f"{where}: waterfall ends at {values[-1]}, but start plus changes is {expected:g}")
    if kind == "table":
        rows = b.get("rows") or []
        if not isinstance(rows, list) or not rows or not all(isinstance(r, list) and r for r in rows):
            return [f"{where}: table needs non-empty rows"]
        width = len(b.get("head") or []) or len(rows[0])
        if any(len(r) != width for r in rows):
            out.append(f"{where}: every table row needs {width} cells")
    return out


def editable_charts(rec: dict) -> list[dict]:
    """Chart bodies marked editable, on chart slides and inside panels."""
    out = []
    for s in rec["deck"].get("slides") or []:
        b = s.get("body") or {}
        if s.get("kind") == "chart" and b.get("editable"):
            out.append(b)
        for p in b.get("panels") or [] if s.get("kind") == "panels" else []:
            if (p or {}).get("kind") == "chart" and (p.get("body") or {}).get("editable"):
                out.append(p["body"])
    return out


def warnings(rec: dict) -> list[str]:
    """Things that make a slide weaker but do not break the build."""
    out = []
    d = rec["deck"]
    slides = d.get("slides") or []
    if d.get("app") == "google" and editable_charts(rec):
        out.append("editable charts become pictures in Google Slides; drop \"editable\" for a Google deck")
    for i, s in enumerate(slides, 1):
        where, b, k = f"slide {i}", s.get("body") or {}, s.get("kind")
        msg = s.get("message") or ""
        if k not in {"title", "section", "quote"} and not msg:
            out.append(f"{where}: no message (the title should state the conclusion)")
        if len(msg) > 45:
            out.append(f"{where}: message is {len(msg)} chars; aim for 45 or less")
        if "、" in msg and msg.count("、") >= 2 or "。" in msg.rstrip("。"):
            out.append(f"{where}: message may hold two points; split the slide")
        if not has_body(s) and k not in {"title", "section", "agenda"}:
            continue                      # outline stage: body checks start once the body is written
        if k == "panels":
            ps = [p or {} for p in b.get("panels") or []]
            if d.get("density", "present") != "read":
                out.append(f"{where}: panels are for reading decks; in a presentation deck use one exhibit per slide")
            if any(not p.get("note") for p in ps):
                out.append(f"{where}: every panel needs a \"note\" (the one-line insight under it)")
            for j, p in enumerate(ps, 1):
                big = j == 1 and (b.get("layout") == "main" or len(ps) <= 2) or len(ps) <= 2
                if p.get("kind") == "matrix" and not big:
                    out.append(f"{where} panel {j}: a 2x2 needs a large panel; put it first with layout \"main\" or use 2 panels")
            if any(p.get("kind") in {"chart", "stats", "table"} for p in ps) and not s.get("source"):
                out.append(f"{where}: numbers without a source (add \"source\")")
        if k in {"tree", "causal", "options", "sensitivity", "gates"} and s.get("takeaway"):
            out.append(f"{where}: diagrams need the full width; move takeaway into the headline")
        if (k in {"chart", "stats", "table", "options", "sensitivity"} or (k == "flow" and b.get("measures"))
                or (k == "tree" and "total" in b)) and not s.get("source"):
            out.append(f"{where}: numbers without a source (add \"source\")")
        items = b.get("items") or []
        if k == "bullets" and len(items) > 5:
            out.append(f"{where}: {len(items)} bullets; keep 5 or fewer")
        if k == "cards" and not 2 <= len(items) <= 6:
            out.append(f"{where}: cards work with 2 to 6 items")
        if k == "cards" and any(len((it or {}).get("text") or "") > 60 for it in items if isinstance(it, dict)):
            out.append(f"{where}: card text over 60 chars; keep each card to one or two short sentences")
        if k == "image" and b.get("layout") in {"half", "full"} and not (b.get("image") or b.get("path")):
            out.append(f"{where}: {b.get('layout')} layout without a photo")
        for img in walk(b, {"image", "path"}):
            p = media_path(img)
            if p.is_relative_to(MEDIA) and not p.with_suffix(".json").exists() and not s.get("credit"):
                out.append(f"{where}: {img} has no credit; add \"credit\" if the photo is not your own")
        icons = [x for x in walk(b, {"icon"})]
        if icons and len(icons) != len(items or b.get("steps") or icons):
            out.append(f"{where}: only some items have an icon; give every item one or none")
        if k == "chart" and b.get("editable"):
            if b.get("type") == "waterfall":
                out.append(f"{where}: a waterfall cannot be an editable chart; it is drawn with shapes")
            elif b.get("delta") or b.get("marks"):
                out.append(f"{where}: delta and marks are not shown on an editable chart")
        if k == "chart" and b.get("type", "column") in {"column", "bar"} and b.get("highlight") is None and len(b.get("categories") or []) > 3:
            out.append(f"{where}: chart has no highlight; mark the bar the message is about")
    run = 0
    for i, s in enumerate(slides, 1):
        run = run + 1 if s.get("kind") in TEXT_ONLY else 0
        if run == 3:
            out.append(f"slide {i}: three text-only slides in a row; turn one into a chart, table or diagram")
    return out


def cmd_list(_args) -> int:
    for p in sorted(STORE.glob("*.json")):
        ix = (json.loads(p.read_text(encoding="utf-8")) or {}).get("index")
        if not ix:
            continue
        print(f"{p.stem}\t{ix.get('status', '')}\t{ix.get('count', 0)} slides\t{ix.get('title', '')}")
    return 0


def cmd_review(args) -> int:
    """Show the same preflight to every assistant without advancing the edit timestamp."""
    rec = load(args[0])
    if rec.get("handoff"):
        print("Last handoff:", json.dumps(rec["handoff"], ensure_ascii=False))
    errors = problems(rec)
    if errors:
        for error in errors:
            print("✗", error)
        return 1
    d = rec["deck"]
    slides = d["slides"]
    main = [s for s in slides if not s.get("appendixFor")]
    print(f"{d['title']} | {d.get('app', 'powerpoint')} | {d.get('density', 'present')}")
    print(f"Audience: {d.get('audience') or '?'} | Goal: {d.get('goal') or '?'}")
    for i, s in enumerate(slides, 1):
        if s.get("appendixFor"):
            print(f'  補足 A{i - len(main)} → {s["appendixFor"]}')
        if s.get("question"):
            print(f"  ? {s['question']}")
        print(f"{i} [{s['id']}, {s['kind']}] {s.get('message') or s.get('title')}")
        if s.get("argument"):
            a = s["argument"]
            print(f'  根拠 {a["evidence"]} ／ 反論 {a["objection"]} ／ 判断 {a["criterion"]}')
        if s["kind"] == "sensitivity":
            b = s["body"]
            for key, case in zip("AB", b["cases"]):
                net = case["saved"] - case["added"]
                hours = net * b["months"]
                cost = f'{b["budgetYen"]:,}円 ÷ {hours:,}時間' if hours > 0 else "単価は算出不可"
                print(f'  {key} {case["label"]}: 月{case["saved"]}−{case["added"]}＝{net}時間、'
                      f'{b["months"]}か月で{hours}時間、{cost}')
    issues = warnings(rec)
    if any(s.get("question") for s in slides):
        for i, s in enumerate(slides, 1):
            if s["kind"] not in {"title", "section", "agenda"} and not str(s.get("question") or "").strip():
                issues.append(f"slide {i}: missing reader question")
    for field in ("audience", "goal"):
        if not d.get(field):
            issues.append(f"deck.{field} missing")
    for i, s in enumerate(slides, 1):
        for c in s.get("comments") or []:
            if not c.get("done"):
                issues.append(f"slide {i}: open comment {c['id']}")
    chars = sum(len(str(s.get("notes") or "")) for s in main)
    if len(main) != len(slides):
        print(f"本編 {len(main)}枚・質疑用 {len(slides)-len(main)}枚（時間外）")
    if d.get("model"):
        from calculations import ledger
        values = ledger(d["model"])
        for row in d["model"]:
            desc = row.get("source") if "value" in row else f' {row["op"]} '.join(map(str, row["args"]))
            value = format(values[row["id"]], ".10f").rstrip("0").rstrip(".")
            print(f'  {row["id"]} = {value}  ({desc})')
    if d.get("facts"):
        print(f'照合済みの指定項目: {len(d["facts"])}件')
    minutes = d.get("minutes")
    print(f"Notes: {chars} chars (~{chars / 300:.1f} min), budget: {minutes or '?'} min")
    if d.get("density", "present") == "present":
        missing = [str(i) for i, s in enumerate(main, 1) if not str(s.get("notes") or "").strip() and s["kind"] != "section"]
        if missing:
            issues.append(f"slides without presenter notes: {', '.join(missing)}")
    if isinstance(minutes, (int, float)) and minutes > 0 and chars > minutes * 300:
        issues.append("notes exceed the time budget at 300 chars/min")
    for issue in issues:
        print("△", issue)
    for line in proof.report(d, WS):
        print(line)
    print(f"Preflight: {len(slides)} slides, {len(issues)} to review. Verify sources and rendered slides separately.")
    return 0


def cmd_material(args) -> int:
    print(proof.material_report(load(args[0])["deck"], WS, args[1:]))
    return 0


def cmd_check(args) -> int:
    rec = load(args[0])
    errs = problems(rec, draft=True)
    for e in errs:
        print("✗", e)
    if errs:
        return 1
    rec["deck"]["updated"] = now()   # check runs after every edit
    refresh_index(rec)
    save(args[0], rec)
    for w in warnings(rec):
        print("△", w)
    for line in proof.report(rec["deck"], WS):
        print(line)
    open_comments = sum(1 for s in rec["deck"].get("slides") or [] for c in s.get("comments") or [] if not c.get("done"))
    print(f"✓ {args[0]}: {rec['index']['count']} slides, status {rec['index']['status']}, open comments {open_comments}")
    return 0


DRAWN = ("kind", "title", "message", "takeaway", "source", "note", "body", "canvas", "credit")   # what the picture shows
PAGE_FIELDS = {*DRAWN, "notes", "question", "comments", "refs"}


def find_page(slides: list, name: str) -> int:
    """A page by its id, or by its number in the deck (backup pages count on)."""
    for i, s in enumerate(slides):
        if s.get("id") == name:
            return i
    if name.isdecimal() and 1 <= int(name) <= len(slides):
        return int(name) - 1
    sys.exit(f"no page: {name} (pages: {', '.join(str(s.get('id')) for s in slides)})")


def set_field(page: dict, path: str, value) -> None:
    """Change the value at a path such as "message" or "body.items.1.text". None removes a key."""
    keys = path.split(".")
    if keys[0] not in PAGE_FIELDS:
        sys.exit(f"cannot set {path} (fields: {', '.join(sorted(PAGE_FIELDS))})")
    node = page
    for key, following in zip(keys, [*keys[1:], None]):
        if isinstance(node, list):
            if not key.isdecimal() or int(key) >= len(node):
                sys.exit(f"{path}: no entry {key}; write the whole list to add or remove entries")
            key = int(key)
        elif not isinstance(node, dict):
            sys.exit(f"{path}: {key} is below a plain value")
        if following is None:
            if value is None and isinstance(node, list):
                sys.exit(f"{path}: write the whole list to add or remove entries")
            if value is None:
                node.pop(key, None)
            else:
                node[key] = value
        else:
            node = node.setdefault(key, {}) if isinstance(node, dict) else node[key]


def cmd_page(args) -> int:
    """Read or change one page. The record is read again right before saving, so the person can go on editing."""
    if len(args) not in (2, 4) or (len(args) == 4 and args[2] != "--set"):
        print(__doc__)
        return 2
    rec = load(args[0])
    slides = rec["deck"].get("slides") or []
    at = find_page(slides, args[1])
    if len(args) == 2:
        print(json.dumps(slides[at], ensure_ascii=False, indent=1))
        return 0
    try:
        changes = json.loads(sys.stdin.read() if args[3] == "-" else args[3])
    except ValueError as e:
        sys.exit(f"--set is not JSON: {e}")
    if not isinstance(changes, dict) or not changes:
        sys.exit("--set needs an object of fields")
    page_id = slides[at].get("id")
    rec = load(args[0])   # stdin may have taken a while
    deck = rec["deck"]
    at = find_page(deck["slides"], page_id or args[1])
    known = set(problems(rec, draft=True))
    page, before = deck["slides"][at], json.dumps(deck["slides"][at], sort_keys=True)
    replaced = copy.deepcopy(page)
    drawn = json.dumps([page.get(k) for k in DRAWN], sort_keys=True)
    for path, value in changes.items():
        if path.startswith("canvas.") and (page.get("canvas") or {}).get("kind") != page.get("kind"):
            page["canvas"] = {"kind": page.get("kind"), "edits": {}, "added": []}   # edits made for another kind do not count
        set_field(page, path, value)
    if errs := [e for e in problems(rec, draft=True) if e not in known]:
        for e in errs:
            print("✗", e)
        return 1
    if json.dumps(page, sort_keys=True) == before:
        print("nothing changed")
        return 0
    edits = deck.get("previewEdits") or {}
    ids = edits.get("ids", []) if edits.get("revision") == deck.get("thumbs") else []
    if page_id:   # the person can go back to it on the screen
        pictured = page_id in (deck.get("thumb_ids") or []) and page_id not in ids
        page_history.keep(STORE.with_name("group-history"), args[0], replaced, by="ai",
                          at=dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
                          picture=(deck.get("thumbs") or "") if pictured else "")
    if deck.get("thumbs") and json.dumps([page.get(k) for k in DRAWN], sort_keys=True) != drawn:
        # The stored picture is out of date: the screen draws this page itself until the next export.
        deck["previewEdits"] = {"revision": deck["thumbs"], "ids": ids if page_id in ids else [*ids, page_id]}
    deck["updated"] = now()
    refresh_index(rec)
    save(args[0], rec)
    for w in warnings(rec):
        if re.match(rf"slide {at + 1}\b", w):
            print("△", w)
    for line in proof.report(deck, WS):
        if line.startswith(f"△ slide {at + 1}:"):
            print(line)
    print(f"✓ {args[0]} {page_id} (slide {at + 1}): {', '.join(changes)}. The screen shows it; the .pptx changes with the next build.")
    return 0


NO_NODE = """Node.js 20.9.0 or newer with npm is needed for export and media preparation.
Outlines, comments, scripts and thumbnails from an existing .pptx work without it.
Tell the user, in their language:
  - macOS: https://nodejs.org (LTS), or `brew install node`
  - Windows: https://nodejs.org (LTS), or `winget install OpenJS.NodeJS.LTS`
  - Linux / WSL: the distribution's package or https://nodejs.org. WSL needs Node.js inside WSL, not the Windows one.
Run the same command again after installing (restart DayShirube if it is still not found)."""


def find_tool(name: str) -> str | None:
    """Full path of node or npm. On Windows npm is npm.cmd, which only starts by its full path. An app started from
    the desktop may have a short PATH, so the usual install folders are searched too."""
    home = Path.home()
    folders = os.environ.get("PATH", "").split(os.pathsep)
    if sys.platform == "win32":
        name = "npm.cmd" if name == "npm" else "node.exe"
        folders += [str(Path(os.environ[key]) / "nodejs") for key in ("ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA") if os.environ.get(key)]
        if os.environ.get("LOCALAPPDATA"):
            folders.append(str(Path(os.environ["LOCALAPPDATA"]) / "Programs" / "nodejs"))
    else:
        nvm = sorted(home.glob(".nvm/versions/node/v*/bin"), key=lambda p: [int(x) for x in re.findall(r"\d+", p.parent.name)], reverse=True)
        folders += ["/opt/homebrew/bin", "/usr/local/bin", str(home / ".volta/bin"), *map(str, nvm)]
    if sys.platform.startswith("linux"):      # WSL also lists the Windows folders; a Windows npm cannot install for Linux
        folders = [folder for folder in folders if not re.match(r"^/mnt/[a-z]/", folder)]
    for folder in folders:
        candidate = Path(folder.strip('"')) / name
        if candidate.is_absolute() and candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    return None


def node_path() -> str:
    exe = find_tool("node")
    if not exe:
        sys.exit(NO_NODE)
    out = subprocess.run([exe, "--version"], capture_output=True, text=True).stdout.strip()
    version = re.fullmatch(r"v(\d+)\.(\d+)\.(\d+)", out)
    if not version or tuple(map(int, version.groups())) < NODE_MIN:
        sys.exit(f"Unsupported Node.js version: {out or 'unknown'}.\n{NO_NODE}")
    return exe


def npm_command(exe: str) -> list[str]:
    folder = Path(exe).parent
    cli = folder / "node_modules/npm/bin/npm-cli.js"
    if cli.is_file():
        return [exe, str(cli)]
    npm = find_tool("npm")
    if not npm:
        sys.exit("npm was not found next to Node.js.\n" + NO_NODE)
    return [npm]


def ensure_node_modules(exe: str | None = None) -> Path:
    """Install the exact versions in export-deps/ once, and again when the pack changes them. No install scripts run."""
    mods, stamp = CACHE / "node_modules", CACHE / "node_modules" / ".slide-deck-lock"
    lock = sys.platform + ":" + hashlib.sha256((DEPS / "package-lock.json").read_bytes()).hexdigest()
    required = json.loads((DEPS / "package.json").read_text(encoding="utf-8"))["dependencies"]
    if stamp.is_file() and stamp.read_text(encoding="utf-8") == lock and all((mods / name / "package.json").is_file() for name in required):
        return mods
    node_exe = exe or node_path()
    command = npm_command(node_exe)
    CACHE.mkdir(parents=True, exist_ok=True)
    for name in ("package.json", "package-lock.json"):
        shutil.copyfile(DEPS / name, CACHE / name)
    env = {**os.environ, "PATH": str(Path(node_exe).parent) + os.pathsep + os.environ.get("PATH", "")}
    env["npm_config_cache"] = str(CACHE / "npm-cache")
    done = subprocess.run([*command, "ci", "--include=optional", "--ignore-scripts", "--no-audit", "--no-fund"], cwd=CACHE, env=env)
    if done.returncode:
        sys.exit("could not download the export parts from registry.npmjs.org (offline, or blocked by a sandbox?)")
    stamp.write_text(lock, encoding="utf-8")
    return mods


def node(script: str, *args: str, quiet: bool = False, env: dict | None = None) -> None:
    exe = node_path()
    mods = ensure_node_modules(exe)
    subprocess.run([exe, str(HERE / script), *args], check=True, stdout=subprocess.DEVNULL if quiet else None,
                   env={**os.environ, "NODE_PATH": str(mods), "SLIDE_FILES": str(FILES), **(env or {})})


def office_font() -> str:
    prof = WS / "data" / "profile.yaml"
    if prof.exists():
        m = re.search(r"^\s*office_font:\s*([^#\n]+)", prof.read_text(encoding="utf-8"), re.M)
        if m:
            return m.group(1).strip().strip("'\"")
    return "Meiryo UI"


def profile_value(key: str, default: str) -> str:
    prof = WS / "data" / "profile.yaml"
    if prof.exists():
        m = re.search(rf"^\s*{key}:\s*([^#\n]+)", prof.read_text(encoding="utf-8"), re.M)
        if m:
            return m.group(1).strip().strip("'\"")
    return default


def report_overflow(overflow: list[dict]) -> None:
    for o in overflow:
        if o.get("kind") == "shrunk":
            print(f"△ slide {o['n']} ({o['id']}): text shrunk from {o['base']}pt to {o['size']}pt to fit: 「{o['text']}」"
                  " → shorten it to match the rest")
        else:
            print(f"△ slide {o['n']} ({o['id']}): text may overflow, needs {o['need']}in of {o['room']}in: 「{o['text']}」"
                  " → shorten it, split the slide or use fewer items")
    if overflow:
        print("  fix the △ above, build again, then draw the thumbnails")


def cmd_build(args) -> int:
    key = args[0]
    rec = load(key)
    errs = problems(rec)
    if errs:
        print("\n".join("✗ " + e for e in errs))
        return 1
    d = rec["deck"]
    out = args[args.index("--out") + 1] if "--out" in args else d.get("file")
    if not out:
        safe = re.sub(r'[\x00-\x1f\\/:*?"<>|]', "_", d["title"]).strip(" .") or key
        if re.fullmatch(r"CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]", safe.split(".")[0], re.I):
            safe = "_" + safe
        out = str(WS / "data" / "docs" / "スライド" / f"{safe}.pptx")
    out = str(Path(out).expanduser().resolve())
    # --app X: an extra copy for another app (its own font), next to the deck's file.
    copy = args[args.index("--app") + 1] if "--app" in args else ("keynote" if "--keynote" in args else None)
    if copy and copy not in APPS:
        sys.exit(f"--app must be one of {sorted(APPS)}")
    font = deck_font(rec, copy)
    if copy and "--out" not in args:
        out = str(Path(out).with_name(Path(out).stem + APPS[copy] + ".pptx"))
    built_ids = [s["id"] for s in d.get("slides") or []]
    overflow = build_pptx(rec, out, font)
    # Every XML part must parse; PowerPoint refuses files that do not.
    from xml.dom import minidom
    with zipfile.ZipFile(out) as z:
        for name in z.namelist():
            if name.endswith(".xml") or name.endswith(".rels"):
                body = z.read(name)
                minidom.parseString(body)
                if str(Path.home()).encode() in body:   # would tell everyone the user name
                    print(f"△ {name} contains a path on this computer; remove it before sharing the file")
        from story import verify_links
        verify_links(z, d["slides"])
    report_overflow(overflow)
    temp_dirs = [Path(tempfile.gettempdir())]
    if os.name != "nt":
        temp_dirs.append(Path("/tmp"))
    if not Path(out).is_relative_to(WS.resolve()) and any(Path(out).is_relative_to(folder.resolve()) for folder in temp_dirs):
        print(f"✓ wrote {out}  (temporary copy; the deck record is unchanged)")
        return 0
    rec = load(key)                       # re-read: the screen may have saved meanwhile
    if copy:
        rec["deck"].pop("keynote_file", None)
        rec["deck"].setdefault("copies", {})[copy] = out
        save(key, rec)
        print(f"✓ wrote {out}  (font: {font})")
        return 0
    rec["deck"]["file"] = out
    rec["deck"]["built"] = now()
    rec["deck"]["updated"] = rec["deck"]["built"]
    rec["deck"]["built_ids"] = built_ids      # slide order inside the .pptx (thumbnails follow it)
    refresh_index(rec)
    save(key, rec)
    print(f"✓ wrote {out}")
    print(f"next: tasks.py slides thumbs {key}")
    return 0


def font_installed(name: str) -> bool:
    key = name.lower().replace(" ", "")
    dirs = [Path("/System/Library/Fonts"), Path("/Library/Fonts"), Path.home() / "Library/Fonts"]
    return any(key in f.name.lower().replace(" ", "") for d in dirs if d.exists() for f in d.rglob("*"))


def build_pptx(rec: dict, out: str, font: str) -> list[dict]:
    """Write the .pptx; returns the text boxes that may overflow (see fitcheck.cjs)."""
    if rec["deck"].get("brand"):
        rec = {**rec, "brand": brands().resolved(rec["deck"]["brand"])}
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as f:
        json.dump(rec, f, ensure_ascii=False)
        tmp = f.name
    fit = tmp + ".fit"
    try:
        node("build.cjs", tmp, out, font, quiet=True, env={"SLIDE_FIT_OUT": fit})
        return json.loads(Path(fit).read_text(encoding="utf-8")) if Path(fit).exists() else []
    finally:
        os.unlink(tmp)
        Path(fit).unlink(missing_ok=True)


def cmd_thumbs(args) -> int:
    key, want = args[0], {int(x) for x in args[1:]}
    rec = load(key)
    deck_file = rec["deck"].get("file")
    if not deck_file or not Path(deck_file).is_file():
        sys.exit("build the deck first")
    base = CACHE / "thumbs" / key
    deck = rec["deck"]
    ids = deck.get("built_ids") or [slide["id"] for slide in deck["slides"]]
    old = deck.get("thumbs") or ""
    previous = CACHE / old if re.fullmatch(rf"thumbs/{key}/r[\w-]+", old) else None
    try:
        with zipfile.ZipFile(deck_file) as archive:
            count = len(ET.fromstring(archive.read("ppt/presentation.xml")).findall("{*}sldIdLst/{*}sldId"))
    except (OSError, zipfile.BadZipFile, KeyError, ET.ParseError):
        sys.exit("cannot read the .pptx; build the deck again")
    if count != len(ids):
        sys.exit("slide count changed; build the deck again")
    if any(number < 1 or number > count for number in want):
        sys.exit(f"the deck has {count} slides")
    if deck.get("thumb_ids") != ids or not previous or not previous.is_dir():
        want.clear()
    numbers = [n for n in range(1, count + 1) if not want or n in want]
    if not numbers:
        sys.exit(f"the deck has {count} slides")
    import thumbs
    base.mkdir(parents=True, exist_ok=True)
    out = Path(tempfile.mkdtemp(prefix="r", dir=base))
    published = False
    try:
        if want:
            for number in range(1, count + 1):
                if number in want:
                    continue
                png = previous / f"slide-{number}.png"
                if png.is_file():
                    shutil.copyfile(png, out / png.name)
                else:
                    numbers.append(number)
        thumbs.draw(Path(deck_file), [number - 1 for number in numbers], deck_font(rec), out)
        rec = load(key)
        current = rec["deck"]
        if any(current.get(field) != deck.get(field) for field in ("file", "built", "built_ids", "thumbs")):
            raise thumbs.Unavailable("the deck was rebuilt during rendering; try again")
        current.update(thumbs=f"thumbs/{key}/{out.name}", thumb_ids=ids, thumbs_at=now())
        refresh_index(rec)
        save(key, rec)
        published = True
    except (thumbs.Unavailable, OSError, subprocess.CalledProcessError) as error:
        print(f"no thumbnails: {error}", file=sys.stderr)
        return 1
    finally:
        if not published:
            shutil.rmtree(out, ignore_errors=True)
    if previous:
        shutil.rmtree(previous, ignore_errors=True)
    print(f"✓ {len(numbers)} thumbnails in {out}")
    return 0


def brands():
    from brand import Brands
    return Brands(WS, FILES, lambda script, *a: node(script, *a, quiet=True))


def deck_font(rec: dict, app: str | None = None) -> str:
    """Font for the app the deck is shown in. PowerPoint: the company template's font, else the profile's
    Office font. Keynote: the same if this Mac has it, else a Mac font. Google Slides: a Google font."""
    name = rec["deck"].get("brand")
    font = (brands().load(name).get("font") if name else "") or office_font()
    app = app or rec["deck"].get("app") or "powerpoint"
    if app == "keynote" and not font_installed(font):
        return profile_value("keynote_font", "Hiragino Sans")
    if app == "google":
        return profile_value("google_font", "Noto Sans JP")
    return font


def cmd_icons(args) -> int:
    ensure_node_modules()
    tags = json.loads((CACHE / "node_modules" / "lucide-static" / "tags.json").read_text(encoding="utf-8"))
    words = [w.lower() for w in args]
    scored = []
    for name, tg in tags.items():
        score = 0
        for w in words:
            score += 4 if name == w else 3 if w in name.split("-") else 2 if w in name else 0
            score += sum(1 for t in tg if w in t.lower())
        if score:
            scored.append((-score, name, tg))
    for _, name, tg in sorted(scored)[:24]:
        print(f"{name}\t{', '.join(tg[:6])}")
    if not scored:
        print("no icon; try another English word (all names: https://lucide.dev/icons)")
    return 0


def fetch(url: str, tries: int = 3) -> bytes:
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90) as r:
                return r.read()
        except Exception:
            if i == tries - 1:
                raise
            time.sleep(1 + i)
    return b""


def commons(params: dict) -> list[dict]:
    q = {"action": "query", "prop": "imageinfo", "iiprop": "url|size|mime|extmetadata", "format": "json", **params}
    pages = (json.loads(fetch(COMMONS + "?" + urllib.parse.urlencode(q))).get("query", {}).get("pages") or {}).values()
    clean = lambda v: re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", html.unescape(re.sub(r"<[^>]+>", "", v or "")))).strip()
    out = []
    for p in sorted(pages, key=lambda x: x.get("index", 0)):
        if not p.get("imageinfo"):
            continue
        ii = p["imageinfo"][0]
        m = ii.get("extmetadata", {})
        out.append({"title": p["title"], "w": ii.get("width"), "h": ii.get("height"), "thumb": ii.get("thumburl"),
                    "page": ii.get("descriptionurl"), "mime": ii.get("mime", ""),
                    "license": clean(m.get("LicenseShortName", {}).get("value")),
                    "author": re.sub(r"\s*\(talk\)", "", clean(m.get("Artist", {}).get("value"))).rstrip(".")[:60],
                    "desc": clean(m.get("ImageDescription", {}).get("value"))[:160]})
    return out


def cmd_photos(args) -> int:
    n = int(args[args.index("--n") + 1]) if "--n" in args else 12
    words = " ".join(a for i, a in enumerate(args) if a != "--n" and (i == 0 or args[i - 1] != "--n"))
    found = [r for r in commons({"generator": "search", "gsrsearch": f"{words} filetype:bitmap", "gsrnamespace": 6,
                                 "gsrlimit": min(40, n * 3), "iiurlwidth": 480})
             if OK_LICENSE.match(r["license"]) and r["mime"] == "image/jpeg"][:n]   # PNGs are mostly icons and diagrams
    if not found:
        print("no usable photo (public domain / CC0 / CC BY / CC BY-SA); try other English words")
        return 1
    tmp = Path(tempfile.mkdtemp(prefix="slide-deck-photos-"))
    files = []
    for i, r in enumerate(found, 1):
        f = tmp / f"{i}.jpg"
        try:
            f.write_bytes(fetch(r["thumb"]))
        except Exception:
            pass
        files.append(str(f))
        land = "横" if (r["w"] or 0) >= (r["h"] or 0) else "縦"
        print(f"{i}. {r['title']} | {r['w']}x{r['h']} {land} | {r['license']} | {r['author']}\n   {r['desc']}")
    sheet = tmp / "sheet.jpg"
    node("media.cjs", "sheet", str(sheet), *files, quiet=True)
    print(f"contact sheet (look at it before choosing): {sheet}")
    print("save one with: slides photo <deck id> \"File:...\"")
    return 0


def cmd_photo(args) -> int:
    key, src = args[0], args[1]
    load(key)
    name = args[args.index("--name") + 1] if "--name" in args else ""
    stem = re.sub(r"[^a-z0-9-]+", "-", (name or Path(src.removeprefix("File:")).stem).lower()).strip("-")[:40] or "photo"
    out_dir = MEDIA / key
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / f"{stem}.jpg"
    credit = None
    if src.startswith("File:"):
        hits = commons({"titles": src, "iiurlwidth": 1920})
        if not hits:
            sys.exit(f"not found on Commons: {src}")
        r = hits[0]
        if not OK_LICENSE.match(r["license"]):
            sys.exit(f"{src}: {r['license'] or 'unknown license'} cannot be used")
        raw = Path(tempfile.mkdtemp()) / "raw"
        raw.write_bytes(fetch(r["thumb"]))
        src_file = raw
        credit = {"author": r["author"], "license": r["license"], "via": "Wikimedia Commons", "source": r["page"]}
    else:
        src_file = Path(src).expanduser()
        if not src_file.is_file():
            sys.exit(f"no such file: {src}")
    node("media.cjs", "resize", str(src_file), str(out), "1920", quiet=True)
    # The note next to the photo: the credit, or null for the user's own picture (no credit needed).
    side = out.with_suffix(".json")
    side.write_text(json.dumps({"credit": credit}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    rel = out.relative_to(FILES).as_posix()
    print(f"✓ {rel}  ({out.stat().st_size // 1024}KB)")
    if credit:
        print(f"  credit (shown in the footer automatically): {credit['author']}／{credit['license']}／Wikimedia Commons")
    print(f'  use: "image": "{rel}"')
    return 0


def main() -> int:
    cmds = {"list", "path", "page", "check", "review", "build", "thumbs", "icons", "photos", "photo", "brand", "material"}
    if len(sys.argv) < 2 or sys.argv[1] not in cmds:
        print(__doc__)
        return 2
    cmd, args = sys.argv[1], sys.argv[2:]
    if cmd == "list":
        return cmd_list(args)
    if cmd == "brand":
        sys.path.insert(0, str(HERE))
        return brands().command(args)
    if cmd in {"icons", "photos"}:
        return (cmd_icons if cmd == "icons" else cmd_photos)(args) if args else 2
    if cmd == "photo" and len(args) < 2:
        print(__doc__)
        return 2
    if not args:
        print(__doc__)
        return 2
    if cmd == "path":
        print(rec_path(args[0]))
        return 0
    return {"page": cmd_page, "material": cmd_material, "check": cmd_check, "review": cmd_review, "build": cmd_build, "thumbs": cmd_thumbs, "photo": cmd_photo}[cmd](args)


if __name__ == "__main__":
    sys.exit(main())
