"""What a Markdown document says about itself: its cover, and where its numbers come from.

A document keeps this in one comment at its end. No reader sees it, and it moves with the file:

  <!-- doc
  cover: {subtitle: 3か月の試行と費用のお願い, to: 部長会, by: サポート課, date: 2026年12月18日}
  toc: true
  sources: [現状メモ.md, 費用の見積もり.xlsx, PROJ-123]
  refs:
    - {text: "1,240件", from: 現状メモ.md, quote: "11月の問い合わせは1,240件。2年前は780件"}
    - {table: 費用の内訳, from: 費用の見積もり.xlsx}      # every number of the tables under this heading
    - {text: "1.6倍", calc: "1240 / 780"}
    - {text: "40%", note: 試行の目標}
    - {text: "60万円", from: 費用の見積もり.xlsx, cell: "費用[合計,金額]"}     # follows the cell (doc_link.py)
  -->

Relative paths start at the folder of the document. The comparison itself is in number_proof.py; nothing here edits a document.

  tasks.py doc material <file, folder, task id or URL> ... [--find <word> ...]    read the material at once, with line numbers
  tasks.py doc check <document.md>                                               compare its numbers with the material
  tasks.py doc sync <document.md or file.xlsx> [--dry]                             bring the numbers that follow an Excel file up to date
  tasks.py doc word <document.md> [--overwrite]                                  save the Word file (doc_shot.py)
"""
from __future__ import annotations

import re
from pathlib import Path

import doc_link
from number_proof import BAD, Library, agrees, amounts, cell_amounts, claims, complaint, material_report, quoted, resolve, rows_of, squeeze, tally

BLOCK = re.compile(r"^<!--[ \t]*doc[ \t]*\r?\n(.*?)^[ \t]*-->[ \t]*$", re.M | re.S)
FENCE = re.compile(r"^[ \t]*(`{3,}|~{3,})")
RULE = re.compile(r"^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$")
COVER = ("title", "subtitle", "to", "by", "date", "label")
KEYS = ("text", "table", "from", "quote", "calc", "note", "cell", "cells")
ORDER = {"#", "no", "no.", "番号", "順", "順番", "手順"}   # columns that count rows


class BadBlock(ValueError):
    """The comment cannot be read. The message is for the person."""

    def __init__(self, message: str, line: int = 0):
        super().__init__(message)
        self.line = line


def split(text: str) -> tuple[dict, str]:
    """(what the comment says, the document without it). Line numbers stay the same."""
    found = BLOCK.search(text)
    if not found:
        return {}, text
    import yaml
    body = text[:found.start()] + "\n" * found[0].count("\n") + text[found.end():]
    try:
        info = yaml.safe_load(found[1]) or {}
    except yaml.YAMLError as ex:
        mark = getattr(ex, "problem_mark", None)
        line = text[:found.start()].count("\n") + 2 + (mark.line if mark else 0)
        raise BadBlock("文書の情報を読めません", line) from None
    if not isinstance(info, dict) or not all(isinstance(info.get(k) or [], list) for k in ("sources", "refs")):
        raise BadBlock("文書の情報の書き方が違います（sources と refs は一覧で書きます）")
    return info, body


def facts(info: dict) -> dict:
    """The cover and the contents page, for the Word export."""
    cover = info.get("cover") if isinstance(info.get("cover"), dict) else {}
    cover = {k: str(cover[k]).strip() for k in COVER if cover.get(k) not in (None, "")}
    return {"cover": cover, "toc": info["toc"] if isinstance(info.get("toc"), bool) else bool(cover)}


def words(line: str) -> str:
    """A line without images, addresses, code and tags: only what a reader reads."""
    line = re.sub(r"!\[[^\]]*\]\([^)]*\)|`[^`]*`|<[^>]+>|https?://\S+", " ", line)
    return re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", line)


def cells(line: str) -> list[str]:
    return [c.strip() for c in re.split(r"(?<!\\)\|", words(line).strip().strip("|"))]


def parts(body: str) -> list[dict]:
    """The readable lines: {"line", "text", "under": headings above it, "cells": when it is a table row}"""
    out, fence, heads, header, lines = [], "", [], None, body.splitlines()
    start = 0
    if lines and lines[0].strip() == "---":   # front matter
        start = next((i + 1 for i, x in enumerate(lines[1:], 1) if x.strip() == "---"), 0)
    for i, raw in enumerate(lines, 1):
        if i <= start:
            continue
        if m := FENCE.match(raw):
            if not fence:
                fence = m[1]
            elif m[1].startswith(fence):
                fence = ""
            continue
        if fence or not raw.strip():
            header = None
            continue
        if m := re.match(r"^(#{1,6})\s+(.+)", raw):
            heads = [h for h in heads if h[0] < len(m[1])] + [(len(m[1]), m[2])]
        row = {"line": i, "text": words(raw), "under": [h[1] for h in heads]}
        if raw.lstrip().startswith("|"):
            if header is None:
                header = cells(raw)
                out.append(row)
                continue
            if RULE.match(raw):
                continue
            row["cells"] = [c for name, c in zip(header + [""] * 50, cells(raw)) if squeeze(name).lower() not in ORDER]
        else:
            header = None
        out.append(row)
    return out


def table_numbers(rows: list[dict], heading: str) -> list[dict]:
    """The numbers of the tables under a heading (its text, or a part of it)."""
    want = squeeze(heading)
    return [{**a, "line": r["line"]} for r in rows if r.get("cells") and want and any(want in squeeze(h) for h in r["under"])
            for c in r["cells"] for a in cell_amounts(c)]


def shown_by(rows: list[dict], refs: list[dict], ref: dict) -> list[dict] | None:
    """The numbers an entry speaks for, or None when the document no longer has them."""
    if ref.get("table"):
        shown = table_numbers(rows, str(ref["table"]))
        own = [a for r in refs if r.get("text") for a in amounts(r["text"])]   # these have an entry of their own (a computed total)
        return [a for a in shown if not any(a["unit"] and agrees(a, m) for m in own)] or shown or None
    text = squeeze(ref.get("text"))
    if not text or not any(text in squeeze(r["text"]) for r in rows):
        return None
    return amounts(ref["text"])


def check(text: str, library: Library) -> dict:
    """{"used", "cover", "toc", "refs": [...], "open": [{"text", "line"}], "values", "total", "bad", "problem", "line": of the problem}"""
    try:
        info, body = split(text)
    except BadBlock as ex:
        return {"used": True, "cover": {}, "toc": False, "refs": [], "open": [], "values": 0, "total": 0, "bad": 1, "problem": str(ex), "line": ex.line}
    refs = [r for r in info.get("refs") or [] if isinstance(r, dict)]
    refs = [{k: str(v) for k, v in r.items() if v is not None} for r in refs]
    out = {**facts(info), "used": bool(refs or info.get("sources")), "refs": [], "open": [], "values": 0, "total": len(refs), "bad": 0, "problem": "", "checks": []}
    if not out["used"]:
        return out
    rows = parts(body)
    shown = [shown_by(rows, refs, r) for r in refs]
    out["refs"] = rows_of(refs, resolve(list(zip(refs, shown)), library, doc_link.compare(body, refs, library)), library, KEYS)
    out["checks"] = doc_link.checks(refs, library)
    out["bad"] = sum(r["state"] in BAD for r in out["refs"])
    mine = quoted(out["refs"]) + [a for r, got in zip(refs, shown) if got for a in (got if r.get("table") else amounts(r["text"]))]
    seen = set()
    for r in rows:
        for a in claims(r["text"]):
            if a["text"] not in seen and not any(agrees(a, m) for m in mine):
                seen.add(a["text"])
                out["open"].append({"text": a["text"], "line": r["line"]})
        out["values"] += sum(not a["unit"] and not any(agrees(a, m) for m in mine) for c in r.get("cells") or [] for a in cell_amounts(c))
    return out


def check_file(path: Path, ws: Path, allowed=None) -> dict:
    return check(path.read_text(encoding="utf-8-sig", errors="replace"), Library(ws, allowed, path.parent))


def report(path: Path, ws: Path) -> tuple[list[str], bool]:
    """(lines for `tasks.py doc check`, whether everything is in order)"""
    got = check_file(path, ws)
    if got["problem"]:
        return [f"✗ {got['problem']}" + (f"（L{got['line']}）" if got["line"] else "")], False
    lines = [f"△ {complaint(r)}" for r in got["refs"] if r["state"] in BAD]
    lines += [f"△ L{x['line']}: no origin yet: {x['text']}" for x in got["open"]]
    if got["values"]:
        lines.append(f"△ {got['values']} numbers in tables have no origin (add {{table: <heading>, from: …}} to refs)")
    lines += [f"△ Excel says 要確認: {x['text']} ({x['from']})" for x in got.get("checks") or []]
    if not got["used"]:
        lines.append("No refs or sources in this document (see the doc-writing skill, business.md)")
    else:
        lines.append(tally({**got, "open": len(got["open"]) + bool(got["values"])}))
    cover = got["cover"]
    lines.append("Word: " + (f"cover ({', '.join(cover)})" if cover else "no cover") + (", contents" if got["toc"] else ", no contents"))
    return lines, not (got["bad"] or got["open"] or got["values"] or got["checks"])


def cli(args: list[str], ws: Path) -> int:
    rest = args[1:]
    if args[:1] == ["material"] and rest and rest[0] != "--find":
        at = rest.index("--find") if "--find" in rest else len(rest)
        print(material_report(rest[:at], Library(ws, base=Path.cwd()), rest[at + 1:]))
        return 0
    if args[:1] == ["sync"] and rest:
        return doc_link.cli(rest, ws)
    if args[:1] == ["check"] and len(rest) == 1:
        path = Path(rest[0]).expanduser()
        if not path.is_file():
            print(f"ありません: {path}")
            return 1
        lines, fine = report(path.resolve(), ws)
        print("\n".join(lines))
        return 0 if fine else 1
    print(__doc__)
    return 2
