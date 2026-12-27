"""Numbers of a document that follow an Excel file.

An entry in the comment at the end of a document (doc_proof.py) may name the cell a number stands for, in the words of
skills-global/doc-writing/sheets.md:

  - {text: "60万円", from: 費用.xlsx, cell: "費用[合計,金額]"}     # the table 費用, the row 合計, the column 金額
  - {text: "3か月", from: 費用.xlsx, cell: 期間}                  # an input with a name; "見積もり!D15" works, too
  - {table: 費用の内訳, from: 費用.xlsx, cells: 費用}              # a whole table: rows and columns with the same names

When the workbook changes, compare() tells which numbers moved, and plan() writes them again in the way they were written
("60万円" becomes "70.5万円", not "705000"). Words are never changed: a person or the AI reads the sentences again.

  tasks.py doc sync <document.md or file.xlsx> [--dry]    bring the numbers up to date (of every document that follows the file)
"""
from __future__ import annotations

import datetime as dt
import os
import re
import shutil
from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path

import sheet_read
from number_proof import AMOUNT, DATE, ROUGH, SCALE, Library, Problem, amounts, plain, rounded, squeeze
from sheet_calc import Unsupported, address, parse_ref, tokens

TABLE = re.compile(r"^(.+?)\[(.+)\]$")
BRACKETS = re.compile(r"[(（\[][^)）\]]*[)）\]]")
MINUS = "-−－▲△"
LOSS = re.compile(r"赤字|不足|減|マイナス|損失|下回|\b(?:loss|short|less|down)\b", re.I)
TOTAL = {"合計", "総計", "計", "小計", "total", "sum"}
ROUNDED = {"%", "倍", "pt"}
FAILED = {"要確認", "Check this"}
# What a reader does not read as text: pictures, code, tags, addresses, and the target of a link
MARKUP = re.compile(r"!\[[^\]]*\]\([^)]*\)|`[^`]*`|<[^>]+>|https?://\S+|\]\([^)]*\)|\[(?=[^\]]*\]\()")
SKIP_DIRS = {"node_modules", "archive", "dist", "build", "venv", "__pycache__"}


class Lost(ValueError):
    """The place in the workbook, or its counterpart in the document, cannot be found. The message tells why."""


# ---- the workbook -----------------------------------------------------------

@dataclass
class Value:
    at: tuple[str, int, int]
    raw: Decimal
    shown: dict          # as amounts() reads the text of the cell
    text: str

    @property
    def negative(self) -> bool:
        return self.raw < 0


@dataclass
class Grid:
    at: tuple[str, int, int]
    columns: dict[str, int]
    rows: dict[str, int]
    twice: set[str]


def same(a: str, b: str) -> bool:
    """金額（円） is 金額, and 利用料(3か月) is 利用料"""
    a, b = squeeze(a).casefold(), squeeze(b).casefold()
    return bool(a) and (a == b or BRACKETS.sub("", a) == BRACKETS.sub("", b) != "")


def pick(names, wanted: str) -> str | None:
    """The name itself, else the only one that is the same but for its brackets."""
    exact = [n for n in names if squeeze(n).casefold() == squeeze(wanted).casefold()]
    found = exact or [n for n in names if same(n, wanted)]
    return found[0] if len(found) == 1 else None


def grid(book: sheet_read.Workbook, name: str) -> Grid:
    """The table with this title, or the one that starts the sheet with this name."""
    def words(row):
        return [c for c, x in row.items() if isinstance(x.value, str) and x.value.strip() and not x.formula]
    found = []
    for s in book.sheets:
        rows: dict[int, dict] = {}
        for (r, c), cell in sorted(s.cells.items()):
            rows.setdefault(r, {})[c] = cell
        heads = [(r + 1, (s.name, r, c)) for (r, c), cell in s.cells.items()
                 if isinstance(cell.value, str) and squeeze(cell.value) == squeeze(name) and len(rows[r]) == 1 and len(words(rows.get(r + 1, {}))) > 1]
        if not heads and squeeze(s.name) == squeeze(name):
            heads = [(r, (s.name, r, min(row))) for r, row in rows.items() if len(words(row)) > 1 and r + 1 in rows][:1]
        for head, at in heads:
            columns, twice = {}, set()
            for c in words(rows[head]):
                label = rows[head][c].value.strip()
                (twice.add if label in columns else lambda _: None)(label)
                columns.setdefault(label, c)
            first, lines, r = min(columns.values()), {}, head + 1
            while r in rows:
                cell = rows[r].get(first)
                label = sheet_read.show(cell.value, cell.code).strip() if cell else ""
                if label and len(rows[r]) > 1:   # a line of one cell is a note under the table
                    (twice.add if label in lines else lambda _: None)(label)
                    lines.setdefault(label, r)
                r += 1
            found.append(Grid(at, columns, lines, twice))
    if len(found) != 1:
        raise Lost(f"{'several tables' if found else 'no table'} {name}")
    return found[0]


def value_at(book: sheet_read.Workbook, at: tuple[str, int, int]) -> Value:
    cell = next((s.cells.get(at[1:]) for s in book.sheets if s.name == at[0]), None)
    where = f"{at[0]}!{address(*at[1:])}"
    if not cell or not isinstance(cell.value, float) or sheet_read.is_date(cell.code):
        raise Lost(f"{where} is not a number")
    text, raw = sheet_read.show(cell.value, cell.code), Decimal(repr(round(cell.value, 10)))
    seen = amounts(text)
    return Value(at, raw, seen[0] if seen else {"value": abs(raw), "unit": "", "text": text, "step": Decimal(1)}, text)


def locate(book: sheet_read.Workbook, where: str) -> tuple[str, int, int]:
    where = str(where).strip()
    if m := TABLE.match(where):
        line, _, name = (x.strip() for x in m[2].replace("、", ",").rpartition(","))
        table = grid(book, m[1].strip())
        row, column = pick(table.rows, line), pick(table.columns, name)
        for label, got in ((line, row), (name, column)):
            if got is None or got in table.twice:
                raise Lost(f"{m[1].strip()} has {'several lines' if got else 'no'} {label or '?'}")
        return table.at[0], table.rows[row], table.columns[column]
    named = {k.casefold(): v for k, v in book.names.items()}
    try:
        [(kind, word)] = tokens(named.get(where.casefold(), where))
        if kind != "ref" or ":" in word:
            raise ValueError
        sheet, r, c, _, _ = parse_ref(word, book.sheets[0].name)
    except (Unsupported, ValueError, IndexError):
        raise Lost(f"no cell {where}") from None
    return sheet, r, c


def failing(book: sheet_read.Workbook) -> list[str]:
    """The checks of the workbook that say 要確認 ("上限に収まる")"""
    out = []
    for s in book.sheets:
        for (r, c), cell in sorted(s.cells.items()):
            if cell.formula and cell.value in FAILED:
                out.append(next((str(s.cells[r, k].value) for k in range(1, c) if (r, k) in s.cells and isinstance(s.cells[r, k].value, str)), f"{s.name}!{address(r, c)}"))
    return out


# ---- one number -------------------------------------------------------------

def fits(a: dict, v: Value, rough: bool = False) -> bool:
    """Whether the number in the text says what the cell says. Percentages may be rounded, amounts only with 約."""
    if a["unit"] and v.shown["unit"] and a["unit"] != v.shown["unit"]:
        return False
    raw = abs(v.raw) * (100 if a["unit"] == "%" else 1)
    return a["value"] in (v.shown["value"], raw) or (rough or a["unit"] in ROUNDED) and a["value"] == rounded(raw, a["step"])


def digits(value: Decimal, least: int = 0, most: int = 10) -> str | None:
    """With thousands separators and as few decimals as say it exactly, or None"""
    for n in range(least, most + 1):
        if round(value, n) == value:
            return f"{value:,.{n}f}"
    return None


def restyle(old: str, v: Value, rough: bool = False) -> str:
    """The value written as `old` is written: 60万円 → 70.5万円, 1,240件 → 1,300件, 57% → 61%"""
    m = AMOUNT.match(plain(old))
    if not m:
        raise Lost(f"{old} is not a number")
    tail, unit = plain(old)[m.end("more") if m["more"] else m.end("s") if m["s"] else m.end("n"):], amounts(old)[0]["unit"]
    scale, places = SCALE.get(m["s"], Decimal(1)), len(m["n"].partition(".")[2])
    bare = "," not in m["n"] and len(m["n"].partition(".")[0]) > 3   # 1240件 stays without a comma
    out = lambda text: (text.replace(",", "") if bare else text) + tail   # noqa: E731
    raw = abs(v.raw) * (100 if unit == "%" else 1) / (10 if (m["u"] or "") == "割" else 1)
    if rough or unit in ROUNDED:
        raw = raw / scale
        places = 1 if m["u"] == "割" and digits(raw, 1, 1) else places
        while places < 3 and raw and not round(raw, places):
            places += 1
        return f"{rounded(raw, Decimal(1).scaleb(-places)):,.{places}f}".replace(",", "" if bare else ",") + m["s"] + tail
    value = v.shown["value"]
    if m["s"]:
        big, small = SCALE["億"], SCALE["万"]
        if (m["more"] or m["s"] == "万") and value >= big and value % small == 0:
            rest = value % big / small
            return f"{value // big:,}億" + (f"{rest:,.0f}万" if rest else "") + tail
        sign = m["s"]
        if m["more"]:   # 1億2,000万 → 9,500万
            places, sign = 0, "億" if value >= big else "万"
            scale = SCALE[sign]
        text = digits(value / scale, places, max(2, places))
        if text and value >= scale:
            return f"{text}{sign}{tail}"
    return out(digits(value) or f"{value:,f}")


# ---- the document -----------------------------------------------------------

@dataclass
class Line:
    """A line of the file with the characters a quote is compared with, and where each of them stands."""
    number: int
    raw: str
    text: str
    places: list[int]

    @classmethod
    def of(cls, number: int, raw: str) -> "Line":
        hidden = {i for m in MARKUP.finditer(raw) for i in range(*m.span())}
        text, places = "", []
        for i, ch in enumerate(raw):
            if i not in hidden:
                for c in squeeze(ch):
                    text += c
                    places.append(i)
        return cls(number, raw, text, places)

    def find(self, words: str) -> list[tuple[int, int]]:
        want = squeeze(words)
        if not want:
            return []
        head = r"(?<![\d.,])" if want[0].isdigit() else ""
        tail = r"(?!\d|[.,]\d|[兆億万千])" if want[-1].isdigit() else ""
        days = [m.span() for m in DATE.finditer(self.text)]   # "月20日" (days per month) is not a piece of 12月20日
        cut = lambda a, b: any(x < b and a < y and not (a <= x and y <= b) for x, y in days)   # noqa: E731
        return [m.span() for m in re.finditer(head + re.escape(want) + tail, self.text) if not cut(*m.span())]


@dataclass
class Edit:
    line: int
    start: int
    end: int
    new: str
    ref: int


def one_number(text: str) -> re.Match:
    text_ = squeeze(text)
    days = [m.span() for m in DATE.finditer(text_)]   # 1月は3,000円
    found = [m for m in AMOUNT.finditer(text_) if not any(a <= m.start() < b for a, b in days)]
    found = found if len(found) == 1 else [m for m in found if m["u"]]
    if len(found) != 1:
        raise Lost(f"write exactly one number in text (「{text}」)")
    return found[0]


def signed(line: Line, start: int) -> bool:
    return start > 0 and line.raw[:start].rstrip()[-1:] in tuple(MINUS)


def value_of(ref: dict, library: Library) -> Value:
    book = library.workbook(str(ref.get("from") or ""))
    return value_at(book, locate(book, ref["cell"]))


def entry(ref: dict, library: Library) -> dict:
    """The state of an entry with `cell`, for number_proof.check_entry."""
    try:
        v, text = value_of(ref, library), str(ref.get("text") or "")
        m = one_number(text)
        got = {"line": 0, "place": f"{v.at[0]} {address(*v.at[1:])}", "spot": list(v.at)}
        rough, minus = bool(ROUGH.search(text)), squeeze(text)[:m.start()][-1:] in tuple(MINUS)
        if not fits(amounts(m[0])[0], v, rough):
            return {**got, "state": "moved", "detail": f"{m[0]} → {'-' if v.negative and not minus else ''}{restyle(m[0], v, rough)}"}
        return {**got, "state": "ok"}
    except Lost as ex:
        return {"state": "cell", "hint": str(ex)}


def tables(lines: list[str], rows: list[dict], heading: str) -> list[list[tuple[int, list[tuple[int, int]]]]]:
    """The Markdown tables under a heading: for each row its line number and where its cells stand."""
    want, out, last = squeeze(heading), [], -9
    for r in rows:
        raw = lines[r["line"] - 1]
        if not raw.lstrip().startswith("|") or not want or not any(want in squeeze(h) for h in r["under"]):
            continue
        bars = [m.start() for m in re.finditer(r"(?<!\\)\|", raw)]
        cells = [(a + 1, b) for a, b in zip(bars, [*bars[1:], len(raw)]) if raw[a + 1:b].strip() or b != len(raw)]
        if "cells" not in r or r["line"] > last + 2:
            out.append([])
        out[-1].append((r["line"], cells))
        last = r["line"]
    return out


def table_edits(ref: dict, n: int, lines: list[str], rows: list[dict], library: Library) -> tuple[list[Edit], list[str], dict]:
    """(changes, what a person has to settle, the state) of an entry with `cells`"""
    book = library.workbook(str(ref.get("from") or ""))
    table = grid(book, str(ref["cells"]))
    edits, open_, matched = [], [], False
    for found in tables(lines, rows, str(ref.get("table") or "")):
        (at, head), body = found[0], found[1:]
        names = [pick(table.columns, lines[at - 1][a:b]) for a, b in head]
        first = next((i for i, (a, b) in enumerate(head) if any(pick(table.rows, lines[r - 1][x[i][0]:x[i][1]]) for r, x in body if i < len(x))), None)
        if first is None or not any(x for i, x in enumerate(names) if i != first):
            continue
        matched, seen, loss = True, set(), next((c for r, _ in body for c in "▲△" if c in lines[r - 1]), "-")
        for r, cells in body:
            label = lines[r - 1][slice(*cells[first])].strip() if first < len(cells) else ""
            row = pick(table.rows, label)
            for i, (a, b) in enumerate(cells):
                if i == first or i >= len(names) or not names[i]:
                    continue
                line = Line.of(r, lines[r - 1][:b])
                numbers = [m for m in AMOUNT.finditer(line.text) if line.places[m.start()] >= a]
                if len(numbers) != 1 or not re.match(rf"^[\s*+~約¥$€£{MINUS}]*\d", plain(lines[r - 1][a:b])):   # a remark ("月9万円") is not a value
                    continue
                if row is None or row in table.twice:
                    open_.append(f"the row {squeeze(label) or '?'} is not in the Excel table" if row is None else f"the Excel table has several rows {row}")
                    break
                seen.add(row)
                try:
                    v = value_at(book, (table.at[0], table.rows[row], table.columns[names[i]]))
                except Lost as ex:
                    open_.append(str(ex))
                    continue
                m = numbers[0]
                start, end = line.places[m.start()], line.places[m.end() - 1] + 1
                minus = signed(line, start)
                if fits(amounts(m[0])[0], v) and minus == v.negative:
                    continue
                if minus:
                    start = max(line.raw.rfind(c, 0, start) for c in MINUS)
                edits.append(Edit(r, start, end, (loss if v.negative else "") + restyle(m[0], v), n))
        if any(squeeze(x).casefold() in TOTAL for x in seen):   # a table with its total shows every row
            open_ += [f"the Excel table has another row: {x}" for x in table.rows if x not in seen]
    if not matched:
        raise Lost(f"no table under {ref.get('table')} has the rows and columns of {ref['cells']}")
    moved, open_ = [f"{lines[e.line - 1][e.start:e.end]} → {e.new}" for e in edits], list(dict.fromkeys(open_))
    state = {"state": "moved" if moved else "rows" if open_ else "ok", "line": 0, "place": f"{table.at[0]} {address(*table.at[1:])}", "spot": list(table.at)}
    # detail is for the screen, hint for the AI
    return edits, open_, {**state, **({"detail": "、".join(moved[:3]) + ("…" if len(moved) > 3 else "")} if moved else {}), **({"hint": "; ".join(open_[:5])} if open_ else {})}


def compare(body: str, refs: list[dict], library: Library) -> dict[int, dict]:
    """The states of the entries with `cells`. Those with `cell` are compared by entry()."""
    from doc_proof import parts
    out, lines, rows = {}, body.splitlines(), parts(body)
    for n, ref in enumerate(refs):
        if ref.get("cells"):
            try:
                out[n] = table_edits(ref, n, lines, rows, library)[2]
            except Problem as ex:
                out[n] = {"state": ex.state, "detail": str(ex)}
            except Lost as ex:
                out[n] = {"state": "cell", "hint": str(ex)}
    return out


def checks(refs: list[dict], library: Library) -> list[dict]:
    """[{"text": 上限に収まる, "from"}]: checks that fail in the workbooks the document follows"""
    out = []
    for source in dict.fromkeys(str(r.get("from")) for r in refs if r.get("cell") or r.get("cells")):
        try:
            out += [{"text": x, "from": source} for x in failing(library.workbook(source))]
        except Problem:
            pass
    return out


def text_edits(refs: list[dict], n: int, page: list[Line], taken: list[Edit], library: Library) -> tuple[list[Edit], list[str]]:
    ref = refs[n]
    v, text = value_of(ref, library), str(ref["text"])
    m, rough = one_number(text), bool(ROUGH.search(text))
    if fits(amounts(m[0])[0], v, rough):
        return [], []
    origin = lambda r: tuple(r.get(k) for k in ("from", "cell", "quote", "calc", "note"))   # noqa: E731
    others = [r for r in refs if r.get("text") and origin(r) != origin(ref) and squeeze(m[0]) in squeeze(r["text"])]
    if any(squeeze(r["text"]) == squeeze(text) for r in others):
        return [], [f"「{text}」 stands for two different origins. Write more words in `text` (合計は{text}) so that each has its own"]
    edits, open_ = [], []
    for line in page:
        for a, _ in line.find(text):
            a, b = a + m.start(), a + m.end()
            if any(x <= a and b <= y for r in others if len(squeeze(r["text"])) > len(squeeze(text)) for x, y in line.find(r["text"])):
                continue   # part of a longer entry with another origin
            start, end = line.places[a], line.places[b - 1] + 1
            if any(e.line == line.number and e.start < end and start < e.end for e in taken):
                continue
            minus = signed(line, start)
            if minus != v.negative and not (v.negative and LOSS.search(line.raw)):
                open_.append(f"L{line.number}: the value is now {v.text}. Write the sentence again")
            elif re.search(r"[*_`|<>]", line.raw[start:end]):
                open_.append(f"L{line.number}: marks inside {line.raw[start:end]}")
            else:
                edits.append(Edit(line.number, start, end, restyle(m[0], v, rough), n))
    return edits, open_


def entries_at(lines: list[str], count: int) -> list[tuple[int, int]]:
    """The lines (from, to) of each entry of refs in the comment, or [] when they cannot be told apart."""
    top = next((i for i, x in enumerate(lines) if re.match(r"^refs:\s*$", x)), None)
    if top is None:
        return []
    starts, indent, end = [], None, len(lines)
    for i in range(top + 1, len(lines)):
        if m := re.match(r"^(\s*)-\s", lines[i]):
            indent = len(m[1]) if indent is None else indent
            if len(m[1]) == indent:
                starts.append(i)
        elif re.match(r"^(\S+:|[ \t]*-->)", lines[i]):
            end = i
            break
    return list(zip(starts, [*starts[1:], end])) if len(starts) == count else []


def plan(text: str, library: Library) -> dict:
    """{"text": the document with its numbers up to date, "changes": [{"line", "before", "after", "old", "new"}],
    "open": [what a person or the AI has to settle], "checks": checks()}. Nothing is written here."""
    from doc_proof import BLOCK, parts, split
    text = text.replace("\r\n", "\n")
    info, body = split(text)
    refs = [{k: str(v) for k, v in r.items() if v is not None} for r in info.get("refs") or [] if isinstance(r, dict)]
    lines, rows, raw = body.split("\n"), parts(body), text.split("\n")
    edits, open_ = [], []

    def attempt(run, ref):
        try:
            got = run()
            edits.extend(got[0])
            open_.extend(got[1])
        except (Problem, Lost) as ex:
            open_.append(f"「{ref.get('text') or ref.get('table')}」 {ex or getattr(ex, 'state', '')}")

    for n, ref in enumerate(refs):
        if ref.get("cells"):
            attempt(lambda: table_edits(ref, n, lines, rows, library), ref)
    page, found = [Line.of(r["line"], lines[r["line"] - 1]) for r in rows], BLOCK.search(text)
    top = text[:found.start()].count("\n") if found else len(raw)
    comment = raw[top:]
    cover = False
    for i, line in enumerate(comment):   # the cover is read, too
        if re.match(r"^\S", line):
            cover = line.startswith("cover:")
        if cover:
            page.append(Line.of(top + i + 1, line))
    for n, ref in enumerate(refs):
        if ref.get("cell") and ref.get("text"):
            attempt(lambda: text_edits(refs, n, page, edits, library), ref)

    # The entries follow their numbers, or the next comparison would look for the old ones
    places, moved = entries_at(comment, len(refs)), {e.ref: e.new for e in edits if refs[e.ref].get("cell")}
    if moved and not places:
        return {"text": text, "changes": [], "open": ["the refs of this document cannot be told apart. Write one entry in each line"], "checks": checks(refs, library)}
    marks = []
    for n, new in moved.items():
        a, b = places[n]
        for i in range(a, b):
            if key := re.search(r"\btext:\s*", comment[i]):
                line = Line.of(top + i + 1, comment[i])
                span = next((s for s in line.find(refs[n]["text"]) if line.places[s[0]] >= key.end()), None)
                if span:
                    m = one_number(refs[n]["text"])
                    marks.append(Edit(line.number, line.places[span[0] + m.start()], line.places[span[0] + m.end() - 1] + 1, new, n))
                break
    edits = list({(e.line, e.start): e for e in edits}.values())
    out = list(raw)
    for e in sorted([*edits, *marks], key=lambda e: (e.line, -e.start)):
        out[e.line - 1] = out[e.line - 1][:e.start] + e.new + out[e.line - 1][e.end:]
    after = "\n".join(out)
    if edits:
        now = [{k: str(v) for k, v in r.items() if v is not None} for r in split(after)[0].get("refs") or []]
        if len(marks) != len(moved) or [{**r, "text": ""} for r in now] != [{**r, "text": ""} for r in refs]:
            return {"text": text, "changes": [], "open": ["the refs of this document could not be changed safely. Change the numbers by hand"], "checks": checks(refs, library)}
    readable = {r["line"] for r in rows}
    for n in moved:   # a diagram is not touched
        for i, line in enumerate(lines, 1):
            if i not in readable and Line.of(i, line).find(refs[n]["text"]):
                open_.append(f"L{i}: a diagram or code still says {refs[n]['text']}")
    changes = [{"line": e.line, "old": raw[e.line - 1][e.start:e.end], "new": e.new, "before": raw[e.line - 1].strip(), "after": out[e.line - 1].strip()}
               for e in sorted(edits, key=lambda e: (e.line, e.start))]
    return {"text": after, "changes": changes, "open": list(dict.fromkeys(open_)), "checks": checks(refs, library)}


# ---- which documents follow a workbook --------------------------------------

def followers(book: Path, ws: Path, allowed=None) -> list[dict]:
    """[{"path", "name", "moved": entries that no longer agree}]: documents beside the workbook that name its cells"""
    from doc_proof import BadBlock, check, split
    root = book.parent.parent if book.parent.name.casefold() in {"refs", "docs", "data", "sheets", "excel"} else book.parent
    out, seen = [], 0
    for folder, dirs, files in os.walk(root):
        dirs[:] = sorted(d for d in dirs if not d.startswith(".") and d not in SKIP_DIRS)
        seen += 1 + len(files)
        if seen > 4000:
            break
        for name in sorted(files):
            path = Path(folder) / name
            if path.suffix.lower() not in (".md", ".markdown") or ".private." in name or path.stat().st_size > 1_000_000:
                continue
            text = path.read_text(encoding="utf-8-sig", errors="replace")
            if "<!-- doc" not in text or book.name not in text:
                continue
            library = Library(ws, allowed, path.parent)
            try:
                refs = [r for r in split(text)[0].get("refs") or [] if isinstance(r, dict)]
                if allowed:
                    allowed(str(path))
            except (BadBlock, PermissionError, FileNotFoundError):
                continue
            if any((r.get("cell") or r.get("cells")) and library.path(str(r.get("from"))).resolve() == book.resolve() for r in refs):
                got = check(text, library)
                out.append({"path": str(path), "name": name, "moved": sum(r["state"] in ("moved", "cell", "rows") for r in got["refs"])})
    return out


# ---- command line -----------------------------------------------------------

def keep(path: Path, ws: Path) -> Path:
    to = ws / ".bridge" / "doc-backup" / f"{path.stem}-{dt.datetime.now():%Y%m%d-%H%M%S}{path.suffix}"
    to.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(path, to)
    for old in sorted(to.parent.iterdir(), key=lambda p: p.stat().st_mtime)[:-50]:
        old.unlink()
    return to


def sync(path: Path, ws: Path, dry: bool = False) -> tuple[list[str], bool]:
    """(what happened, whether nothing is left to settle)"""
    data = path.read_bytes()
    text = data.decode("utf-8")
    got = plan(text, Library(ws, None, path.parent))
    lines = [f"== {path}"]
    for c in got["changes"]:
        lines.append(f"L{c['line']}: {c['old']} → {c['new']}\n    {c['after'][:200]}")
    if got["changes"] and not dry:
        kept = keep(path, ws)
        path.write_bytes((got["text"].replace("\n", "\r\n") if "\r\n" in text else got["text"]).encode("utf-8"))
        lines.append(f"{len(got['changes'])} numbers changed (before: {kept})")
        lines.append("Read these sentences again: headings and conclusions may no longer be true. Then run `doc check`")
        if (word := path.with_suffix(".docx")).exists():
            lines.append(f"{word.name} still has the old numbers: `doc word {path.name} --overwrite`")
    elif got["changes"]:
        lines.append(f"{len(got['changes'])} numbers would change (nothing is written with --dry)")
    else:
        lines.append("no number to change")
    lines += [f"△ {x}" for x in got["open"]] + [f"△ Excel says 要確認: {x['text']} ({x['from']})" for x in got["checks"]]
    return lines, not (got["open"] or got["checks"])


def cli(args: list[str], ws: Path) -> int:
    from doc_proof import BadBlock
    names = [a for a in args if a != "--dry"]
    if len(names) != 1 or names[0].startswith("-"):
        print(__doc__)
        return 2
    path = Path(names[0]).expanduser().resolve()
    if not path.is_file():
        print(f"ありません: {path}")
        return 1
    files = [Path(x["path"]) for x in followers(path, ws)] if path.suffix.lower() in (".xlsx", ".xlsm") else [path]
    if not files:
        print(f"no document beside {path.name} names its cells (see the doc-writing skill, business.md)")
    fine = True
    for f in files:
        try:
            lines, ok = sync(f, ws, "--dry" in args)
        except (BadBlock, UnicodeDecodeError) as ex:
            lines, ok = [f"✗ {f}: {ex}"], False
        print("\n".join(lines))
        fine = fine and ok
    return 0 if fine else 1
