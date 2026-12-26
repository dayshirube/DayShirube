"""Where the numbers of a deck come from, checked against the material itself (tools/number_proof.py).

A slide keeps `refs`, one entry per number, or one for a whole exhibit:
  {"text": "1,240件", "from": "/abs/memo.md", "quote": "11月の問い合わせは1,240件"}
  {"at": "body", "from": "/abs/report.xlsx"}                 # every number of the chart or table is in the material
  {"text": "1.6倍", "calc": "1240 / 780"}   {"text": "30分", "note": "試行の目標"}
The result says what a person should look at; it never edits a slide.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[4] / "tools"))
import number_proof
from number_proof import BAD, Library, agrees, amounts, calculate, cell_amounts, claims, complaint, number_of, quoted, resolve, rows_of, squeeze, tally  # noqa: F401

# Positions, sizes and marks inside a body, not claims
NOT_CLAIMS = {"highlight", "decimals", "widths", "align", "from", "to", "start", "end", "at", "x", "y", "cols", "icon", "image", "path",
              "layout", "side", "type", "no", "current", "focus", "format", "editable", "legend", "unit", "suffix"}


def lookup(slide: dict, path: str):
    node = slide
    for key in str(path).split("."):
        if isinstance(node, dict):
            node = node.get(key)
        elif isinstance(node, list) and key.isdecimal() and int(key) < len(node):
            node = node[int(key)]
        else:
            return None
    return node


def exhibit_numbers(node, key: str = "") -> list[dict]:
    """Every number drawn in a chart, table or other body, as amounts."""
    if isinstance(node, dict):
        return [a for k, v in node.items() if k not in NOT_CLAIMS for a in exhibit_numbers(v, k)]
    if isinstance(node, list):
        return [a for v in node for a in exhibit_numbers(v, key)]
    if isinstance(node, bool) or node is None:
        return []
    if isinstance(node, (int, float)):
        return [number_of(node)]
    if key == "values" or key == "rows":   # table cells: "180万円", "1,240"
        return [] if re.fullmatch(r"H[0-4]", str(node)) else cell_amounts(node)
    return claims(node)


def slide_texts(slide: dict) -> list[str]:
    """What the slide says, without the sources, the script and the comments."""
    out = []

    def walk(node, key=""):
        if isinstance(node, dict):
            for k, v in node.items():
                if k not in NOT_CLAIMS:
                    walk(v, k)
        elif isinstance(node, list):
            for v in node:
                walk(v, key)
        elif isinstance(node, str):
            out.append(node)

    walk({k: slide.get(k) for k in ("title", "message", "takeaway", "body", "note")})
    out += [x.get("text") for x in (slide.get("canvas") or {}).get("added") or [] if isinstance(x, dict) and isinstance(x.get("text"), str)]
    return out


def shown_by(slide: dict, ref: dict) -> list[dict] | None:
    """The numbers an entry speaks for, or None when the slide no longer has them."""
    if at := ref.get("at"):
        shown = exhibit_numbers(lookup(slide, at), str(at).split(".")[-1])
        own = [a for r in refs_of(slide) if r.get("text") for a in amounts(r["text"])]   # these have an entry of their own (a computed "1.6倍")
        return [a for a in shown if not any(a["unit"] and agrees(a, m) for m in own)] or shown or None
    text = str(ref.get("text") or "")
    shown = amounts(text)
    return shown if squeeze(text) and (squeeze(text) in squeeze("\n".join(slide_texts(slide))) or _drawn(slide, shown)) else None


def _drawn(slide: dict, shown: list[dict]) -> bool:
    """A number typed as a value (780 in a chart) for a text such as "780件"."""
    values = {a["value"] for a in exhibit_numbers(slide.get("body") or {})}
    return bool(shown) and all(a["value"] in values for a in shown)


def refs_of(slide: dict) -> list[dict]:
    refs = slide.get("refs")
    return [r for r in refs if isinstance(r, dict)] if isinstance(refs, list) else []


def used(deck: dict) -> bool:
    return bool(deck.get("sources")) or any(refs_of(s) for s in deck.get("slides") or [])


def check(deck: dict, library: Library) -> dict:
    """{"slides": {id: {"refs": [...], "open": ["30分", ...]}}, "total", "bad", "open"}"""
    slides = [s for s in deck.get("slides") or [] if isinstance(s, dict)]
    entries = [(s, ref, shown_by(s, ref)) for s in slides for ref in refs_of(s)]
    results = resolve([(ref, shown) for _, ref, shown in entries], library)
    covered = [a for (_, ref, shown) in entries if shown and ref.get("text") for a in amounts(ref["text"])]
    out, total, bad, loose, start = {}, 0, 0, 0, 0
    for s in slides:
        refs = refs_of(s)
        rows = rows_of(refs, results[start:start + len(refs)], library, ("text", "at", "from", "quote", "calc", "note"))
        start += len(refs)
        whole = [r["at"] for r in rows if r.get("at") and r["state"] != "gone"]
        mine = covered + quoted(rows) + [a for at in whole for a in exhibit_numbers(lookup(s, at), str(at).split(".")[-1])]
        drawn = [] if s.get("kind") in {"title", "section", "agenda", "timeline"} else exhibit_numbers(s.get("body") or {})
        # Text first, then the values of a chart or table as one entry
        missing = list(dict.fromkeys(a["text"] for t in slide_texts(s) for a in claims(t) if not any(agrees(a, m) for m in mine)))
        values = [a for a in drawn if not a["unit"] and not any(agrees(a, m) for m in mine)]
        total += len(rows)
        bad += sum(r["state"] in BAD for r in rows)
        loose += len(missing) + bool(values)
        out[str(s.get("id"))] = {"refs": rows, "open": missing, "values": len(values)}
    return {"slides": out, "total": total, "bad": bad, "open": loose, "used": used(deck)}


def report(deck: dict, ws: Path) -> list[str]:
    """Lines for `slides check` and `slides review`."""
    result = check(deck, Library(ws))
    if not result["used"]:
        return []
    lines = []
    for n, s in enumerate(deck.get("slides") or [], 1):
        entry = result["slides"].get(str(s.get("id")), {"refs": [], "open": [], "values": 0})
        lines += [f"△ slide {n}: {complaint(r)}" for r in entry["refs"] if r["state"] in BAD]
        if entry["open"]:
            lines.append(f"△ slide {n}: no origin yet: {'、'.join(entry['open'])} (add to \"refs\")")
        if entry["values"]:
            lines.append(f"△ slide {n}: the values of the chart or table have no origin (add {{\"at\": \"body\", \"from\": …}} to \"refs\")")
    return [*lines, tally(result)]


def material_report(deck: dict, ws: Path, words: list[str]) -> str:
    """The sources of a deck with their numbered lines (`slides material`)."""
    sources = deck.get("sources") or []
    return number_proof.material_report(sources, Library(ws), words) if sources else "no materials: write paths, task ids or web pages into deck.sources"
