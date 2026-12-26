"""Reads an Excel file as it stands: values, formulas, and how the numbers are shown. No packages needed, and nothing here changes a file.

load() gives everything; view() is what the document viewer shows (js/features/sheet-view.js).
"""
from __future__ import annotations

import datetime as dt
import re
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from xml.etree import ElementTree as ET

from sheet_calc import EPOCH, PART, Unsupported, address, column_number, parse_ref, shift, tokens

MAX_XML = 300 * 1024 * 1024   # unpacked, all parts together
BUILT_IN = {1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 9: "0%", 10: "0.00%", 11: "0.00E+00", 14: "yyyy/m/d", 15: "yyyy/m/d", 16: "m/d", 17: "yyyy/m",
            18: "h:mm", 19: "h:mm:ss", 20: "h:mm", 21: "h:mm:ss", 22: "yyyy/m/d h:mm", 37: "#,##0", 38: "#,##0", 39: "#,##0.00", 40: "#,##0.00",
            **{i: "yyyy/m/d" for i in (*range(27, 37), *range(50, 59))}}
QUOTED = re.compile(r'"([^"]*)"|\\(.)|_.|\*.|\[(?:\$([^\]-]*)[^\]]*|[^\]]*)\]')

DATE_PART = re.compile(r'"[^"]*"|\\.|_.|\*.|\[[^\]]*\]|(y+|m+|d+|h+|s+|g+|e+|a{3,4})', re.I)


@dataclass
class Cell:
    value: object = None   # float, str, bool or None; an error stands as its text, "#DIV/0!"
    formula: str = ""      # with its "="
    code: str = ""         # number format
    bold: bool = False
    error: bool = False


@dataclass
class Sheet:
    name: str
    cells: dict[tuple[int, int], Cell] = field(default_factory=dict)
    part: str = ""
    hidden: bool = False


@dataclass
class Workbook:
    sheets: list[Sheet]
    names: dict[str, str]

    def raw(self) -> dict[str, dict]:
        """What sheet_calc.Book works on."""
        return {s.name: {k: c.formula or c.value for k, c in s.cells.items() if c.formula or c.value is not None} for s in self.sheets}


def local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _text(el) -> str:
    """The text of a string, without the readings written above it (rPh)."""
    out = []
    for x in el:
        if local(x.tag) == "t":
            out.append(x.text or "")
        elif local(x.tag) == "r":
            out += [t.text or "" for t in x if local(t.tag) == "t"]
    return re.sub(r"_x000[dD]_", "", "".join(out))


def _styles(z: zipfile.ZipFile) -> list[tuple[str, bool]]:
    """(number format, bold) of each cell style"""
    if "xl/styles.xml" not in z.namelist():
        return []
    root = ET.fromstring(z.read("xl/styles.xml"))
    codes, fonts, out = dict(BUILT_IN), [], []
    for part in root:
        if local(part.tag) == "numFmts":
            codes.update({int(x.get("numFmtId")): x.get("formatCode") or "" for x in part})
        elif local(part.tag) == "fonts":
            fonts = [any(local(x.tag) == "b" and x.get("val") not in ("0", "false") for x in f) for f in part]
        elif local(part.tag) == "cellXfs":
            for x in part:
                font = int(x.get("fontId") or 0)
                out.append((codes.get(int(x.get("numFmtId") or 0), ""), font < len(fonts) and fonts[font]))
    return out


def _cells(xml: bytes, shared: list[str], styles: list[tuple[str, bool]]) -> dict[tuple[int, int], Cell]:
    out, masters, row_at = {}, {}, 0
    for row in ET.fromstring(xml).iter():
        if local(row.tag) != "row":
            continue
        row_at, col_at = int(row.get("r") or row_at + 1), 0
        for c in row:
            if local(c.tag) != "c":
                continue
            at = PART.fullmatch(c.get("r") or "")
            col_at = column_number(at[2]) if at else col_at + 1
            parts = {local(x.tag): x for x in c}
            kind, v = c.get("t") or "n", parts["v"].text if "v" in parts else None
            code, bold = styles[s] if (s := int(c.get("s") or 0)) < len(styles) else ("", False)
            cell = Cell(code=code, bold=bold)
            if kind == "inlineStr":
                cell.value = _text(parts["is"]) if "is" in parts else None
            elif v is None:
                pass
            elif kind == "s":
                cell.value = shared[int(v)] if int(v) < len(shared) else ""
            elif kind == "b":
                cell.value = v.strip() == "1"
            elif kind in ("str", "e", "d"):
                cell.value, cell.error = v, kind == "e"
            else:
                cell.value = float(v)
            if "f" in parts:
                f = parts["f"]
                if f.get("t") == "shared" and not f.text:
                    text, r, k = masters.get(f.get("si"), ("", row_at, col_at))
                    try:
                        cell.formula = shift(text, row_at - r, col_at - k)
                    except Unsupported:
                        cell.formula = text
                else:
                    cell.formula = f.text or ""
                    if f.get("t") == "shared":
                        masters[f.get("si")] = (cell.formula, row_at, col_at)
                cell.formula = "=" + cell.formula if cell.formula else ""
            if cell.value is not None or cell.formula:
                out[row_at, col_at] = cell
    return out


def load(path: Path) -> Workbook:
    try:
        with zipfile.ZipFile(path) as z:
            if sum(i.file_size for i in z.infolist()) > MAX_XML:
                raise ValueError("too large")
            return read(z)
    except (zipfile.BadZipFile, ET.ParseError, KeyError, ValueError, IndexError, TypeError) as ex:
        raise RuntimeError(f"ファイルを開けませんでした（{type(ex).__name__}）") from None


def read(z: zipfile.ZipFile) -> Workbook:
    shared = [_text(x) for x in ET.fromstring(z.read("xl/sharedStrings.xml"))] if "xl/sharedStrings.xml" in z.namelist() else []
    styles, sheets, names = _styles(z), [], {}
    rels = {r.get("Id"): (r.get("Target") or "") for r in ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))}
    for x in ET.fromstring(z.read("xl/workbook.xml")).iter():
        if local(x.tag) == "sheet":
            target = rels.get(next((v for k, v in x.attrib.items() if local(k) == "id"), ""), "")
            part = target.lstrip("/") if target.startswith("/") else "xl/" + target
            if "worksheets/" in part and part in z.namelist():   # a chart sheet has no cells
                sheets.append(Sheet(x.get("name") or "", _cells(z.read(part), shared, styles), part, x.get("state") in ("hidden", "veryHidden")))
        elif local(x.tag) == "definedName" and x.text and x.get("localSheetId") is None and not (x.get("name") or "").startswith("_xlnm."):
            names[x.get("name")] = x.text
    return Workbook(sheets, names)


# ---- how a number is shown --------------------------------------------------

def plain(v) -> str:
    """A value without a format, as Excel's General shows it."""
    if isinstance(v, bool):
        return "TRUE" if v else "FALSE"
    if isinstance(v, (int, float)):
        text = f"{v:.12g}"
        return f"{v:.0f}" if "e" in text and abs(v) < 1e15 and v == int(v) else text
    return "" if v is None else str(v)


def is_date(code: str) -> bool:
    return bool(re.search(r"[ymdhsge]", QUOTED.sub("", code.split(";")[0]), re.I)) and code.lower() != "general" and "E+" not in code


def show(v, code: str = "") -> str:
    """The value with its number format: 0.4 with "0%" is 40%. A format this does not know leaves the plain number."""
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not code or code.lower() in ("general", "@"):
        return plain(v)
    if is_date(code):
        return _date(v, code.split(";")[0])
    parts = code.split(";")
    part = parts[1] if v < 0 and len(parts) > 1 and parts[1] else parts[2] if v == 0 and len(parts) > 2 else parts[0]
    signed = v < 0 and part is parts[0]
    bare = QUOTED.sub("", part)
    m = re.search(r"[#0?][#0?,]*(?:\.([0#?]*))?", bare)
    if not m:
        return QUOTED.sub(_literal, part)
    if "/" in bare or "E+" in bare:
        return plain(v)
    decimals, whole = m[1] or "", m[0].split(".")[0]
    scale = len(whole) - len(whole.rstrip(","))
    n = abs(v) * (100 if "%" in bare else 1) / 1000 ** scale
    from sheet_calc import FUNCTIONS
    n = FUNCTIONS["ROUND"](n, float(len(decimals)))   # half away from zero, as Excel does
    text = f"{n:{',' if ',' in whole.rstrip(',') else ''}.{len(decimals)}f}"
    for optional in reversed(decimals):
        if optional == "0" or not text.endswith("0"):
            break
        text = text[:-1]
    # The digits go where the pattern stands; everything else is written as it is
    holes: list[str] = []
    marks = QUOTED.sub(lambda q: holes.append(_literal(q)) or "\0", part)
    marks = re.sub(r"[#0?][#0?,]*(?:\.[0#?]*)?", lambda _: "\1", marks, count=1)
    marks = re.sub(r"[#0?]", "", marks)
    marks = marks.replace("\1", text)
    return ("-" if signed and n else "") + re.sub("\0", lambda _: holes.pop(0), marks).strip()


def _literal(m) -> str:
    return m[1] if m[1] is not None else m[2] or m[3] or ""


def _date(v: float, code: str) -> str:
    try:
        at = dt.datetime.combine(EPOCH, dt.time()) + dt.timedelta(seconds=round(v * 86400))
    except OverflowError:
        return plain(v)
    code = code.replace("AM/PM", "").replace("am/pm", "")

    def part(m):
        if m[1] is None:
            return _literal(QUOTED.match(m[0]))
        t = m[1].lower()
        if t[0] == "m":   # minutes stand beside hours or seconds
            near = re.search(r"[hH]+[^a-zA-Z]*$", code[:m.start()]) or re.match(r"[^a-zA-Z]*[sS]", code[m.end():])
            n = at.minute if near else at.month
            return f"{n:02d}" if len(t) == 2 else str(n)
        if t[0] in "ge":
            since, era = (2018, "令和") if at >= dt.datetime(2019, 5, 1) else (1988, "平成") if at >= dt.datetime(1989, 1, 8) else (1925, "昭和")
            return str(at.year - since) if t[0] == "e" else era
        if t[0] == "a":
            return "月火水木金土日"[at.weekday()]
        n = {"y": at.year, "d": at.day, "h": at.hour, "s": at.second}[t[0]]
        if t in ("ddd", "dddd"):
            return "月火水木金土日"[at.weekday()]
        return str(n) if t[0] == "y" and len(t) > 2 else f"{n % 100:02d}" if len(t) == 2 else str(n)
    return DATE_PART.sub(part, code).strip()


# ---- for the screen, and as text --------------------------------------------

def used_by(sheets: list[Sheet], names: dict[str, str]) -> set[tuple[str, int, int]]:
    """The cells that some formula reads. A number among them is an input: change it and results change."""
    out, seen = set(), set()
    last = {s.name: max((r for r, _ in s.cells), default=0) for s in sheets}
    cells = {s.name: s.cells for s in sheets}
    by_name = {k.casefold(): v for k, v in names.items()}

    def add(text, here):
        if (text, here) in seen:
            return
        seen.add((text, here))
        sheet, r1, c1, r2, c2 = parse_ref(text, here)
        if sheet not in cells:
            return
        r2 = r2 or last[sheet]
        if (r2 - r1 + 1) * (c2 - c1 + 1) > len(cells[sheet]):
            out.update((sheet, r, c) for r, c in cells[sheet] if r1 <= r <= r2 and c1 <= c <= c2)
        else:
            out.update((sheet, r, c) for r in range(r1, r2 + 1) for c in range(c1, c2 + 1))

    for s in sheets:
        for c in s.cells.values():
            if not c.formula:
                continue
            try:
                for kind, text in tokens(c.formula[1:]):
                    target = by_name.get(text.casefold()) if kind == "name" else text if kind == "ref" else None
                    if target:
                        for k, t in tokens(target.removeprefix("=")):
                            if k == "ref":
                                add(t, s.name)
            except Unsupported:
                continue
    return out


def complete(book: Workbook) -> Workbook:
    """With the results a program that does not calculate has left out"""
    if any(c.formula and c.value is None for s in book.sheets for c in s.cells.values()):
        from sheet_calc import Book, Error
        results, _ = Book(book.raw(), book.names).results()
        for s in book.sheets:
            for at, cell in s.cells.items():
                if cell.value is None and (s.name, *at) in results:
                    v = results[s.name, *at]
                    cell.value, cell.error = str(v) if isinstance(v, Error) else v, isinstance(v, Error)
    return book


def view(book: Workbook, limit: int = 2000) -> dict:
    """{"sheets": [{"name", "total", "rows": [[row number, {column: [text, kind, formula]}]]}], "names": {name: address}}
    kind: n a number, i an input, f a result, e an error, h bold text, t text."""
    complete(book)
    inputs, out = used_by(book.sheets, book.names), []
    for s in book.sheets:
        if s.hidden:
            continue
        rows: dict[int, dict] = {}
        for (r, c), cell in sorted(s.cells.items()):
            if r not in rows and len(rows) >= limit:
                break
            number = isinstance(cell.value, float)
            kind = "e" if cell.error else "f" if cell.formula else "i" if number and (s.name, r, c) in inputs else "n" if number else "h" if cell.bold else "t"
            row = rows.setdefault(r, {})
            row[c] = [show(cell.value, cell.code), kind + ("n" if number and kind == "f" else ""), *([cell.formula] if cell.formula else [])]
        out.append({"name": s.name, "total": len({r for r, _ in s.cells}), "rows": [[r, row] for r, row in rows.items()]})
    return {"sheets": out, "names": {k: v.replace("$", "") for k, v in book.names.items() if len(v) < 200}}


def as_rows(book: Workbook) -> list[dict]:
    """[{"name", "rows": [[text, ...]]}] for reading as text: numbers in full, dates and round percentages as they are shown."""
    def text(c: Cell) -> str:
        if isinstance(c.value, float):
            if is_date(c.code):
                return show(c.value, c.code)
            shown = show(c.value, c.code)
            return shown if shown.endswith("%") and abs(float(shown[:-1].replace(",", "")) / 100 - c.value) < 1e-12 else plain(c.value)
        return plain(c.value)
    out = []
    for s in book.sheets:
        rows: dict[int, list[str]] = {}
        for (r, c), cell in sorted(s.cells.items()):
            row = rows.setdefault(r, [])
            row += [""] * (min(c, 16384) - 1 - len(row)) + [text(cell)]
        out.append({"name": s.name, "rows": [r for r in rows.values() if any(r)]})
    return out


def report(path: Path, only: str = "") -> str:
    """Every cell with its address, value and formula, for `tasks.py sheet show`."""
    book, lines = load(path), []
    if book.names:
        lines.append("names: " + ", ".join(f"{k} = {v}" for k, v in book.names.items()))
    for s in book.sheets:
        if only and s.name != only:
            continue
        lines.append(f"## {s.name}" + (" (hidden)" if s.hidden else ""))
        at, row = 0, []
        for (r, c), cell in sorted(s.cells.items()):
            if r != at:
                lines.append("  " + " | ".join(row)) if row else None
                at, row = r, []
            row.append(f"{address(r, c)} {show(cell.value, cell.code)}" + (f"  {cell.formula}" if cell.formula else ""))
        lines.append("  " + " | ".join(row)) if row else None
    return "\n".join(lines)
