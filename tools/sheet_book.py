"""Excel files with formulas, for the AI: make one, read one, change an input, check one.

  tasks.py sheet make <description.yaml, or -> <out.xlsx> [--overwrite]    a new workbook with live formulas (sheet_make.py)
  tasks.py sheet show <file.xlsx> [--sheet <name>]                         every cell with its address, value and formula
  tasks.py sheet set <file.xlsx> <name or Sheet!B5>=<value> ...            change cells and work out the results again; the rest of the file stays as it is
  tasks.py sheet check <file.xlsx>                                         formulas, results, and the origin of the numbers

A workbook says in plain words where its numbers come from, next to them: "定例の記録.md「期間は1月から3月の3か月」" in the column 根拠 (Basis),
or "出どころ: 見積もり.xlsx" (Source:) under a table. check() compares them with the material, as doc_proof.py does for documents.
"""
from __future__ import annotations

import datetime as dt
import math
import re
import shutil
import sys
import zipfile
from pathlib import Path

import sheet_read
from doc_link import followers
from number_proof import BAD, Library, amounts, check_entry, complaint, rows_of
from sheet_calc import Book, Error, Unsupported, address, hidden, parse_ref, serial, tokens
from sheet_make import BadSpec, Maker, cell_xml

BASIS = {"根拠", "basis"}
SOURCE = re.compile(r"^(?:出どころ|Source):\s*(\S.*)$")
QUOTE = re.compile(r"^(.+?)「(.+)」\s*(.*)$", re.S)
FILE = re.compile(r"^(?:https?://\S+|[A-Z][A-Z0-9]*-\d+|[^「」]+\.[A-Za-z0-9]{2,8})$")


class Refused(ValueError):
    """The change is not made. The message tells why."""


# ---- checks -----------------------------------------------------------------

def same(a, b) -> bool:
    if isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool) and not isinstance(b, bool):
        return abs(a - b) <= 1e-9 * max(1.0, abs(a), abs(b))
    return str(a) == str(b) if isinstance(a, Error) else a == b


def typed_text(cell: sheet_read.Cell) -> str:
    """The number with the digits its format hides: 159.1 in a cell that shows 159円."""
    scaled = cell.value * 100 if "%" in cell.code else cell.value
    digits = next((d for d in range(6) if math.isclose(round(scaled, d), scaled, rel_tol=1e-12, abs_tol=1e-9)), 6)
    return sheet_read.show(cell.value, re.sub(r"0(\.0+)?(?![0.#])", lambda m: "0" + ("." + "0" * digits if digits else ""), cell.code, count=1))


def origins(book: sheet_read.Workbook, library: Library) -> dict:
    """{"used", "refs": [...], "open": [{"text", "line"}], "values", "total", "bad"}: the same form as doc_proof.check"""
    refs, shown, loose, values, used = [], [], [], 0, False
    for s in book.sheets:
        basis, body, own = 0, [], ""   # column of 根拠; the numbers and the title of the table being read
        rows: dict[int, dict[int, sheet_read.Cell]] = {}
        for (r, c), cell in sorted(s.cells.items()):
            rows.setdefault(r, {})[c] = cell
        before = 0
        for r, row in rows.items():
            if r > before + 1:   # an empty row ends a table
                basis, values, body = 0, values + len(body), []
            before = r
            words = {c: str(x.value).strip() for c, x in row.items() if isinstance(x.value, str) and not x.formula}
            head = next((c for c, w in words.items() if w.casefold() in BASIS), 0)
            if head:
                basis, used = head, True
                continue
            typed = [(c, x) for c, x in row.items() if isinstance(x.value, float) and not x.formula and not sheet_read.is_date(x.code)]
            if basis:
                for c, x in typed:
                    if c >= basis:
                        continue
                    text, why = sheet_read.show(x.value, x.code), words.get(basis, "")
                    m = QUOTE.match(why)
                    ref = {"text": text, **({"from": m[1].strip(), "quote": m[2]} if m else {"from": why} if FILE.match(why) else {"note": why} if why else {})}
                    if not why:
                        loose.append({"text": f"{words.get(1, '')} {text}".strip(), "line": r})
                        continue
                    refs.append({**ref, "text": f"{words.get(1, '')} {text}".strip()})
                    if check_entry(ref, amounts(text), library, [])["state"] in BAD:   # the material may say the digits that the format hides
                        text = typed_text(x)
                    shown.append((ref, amounts(text)))
                continue
            if (m := SOURCE.match(words.get(1, ""))) and body:
                used = True
                refs.append({"table": own or s.name, "from": m[1].strip()})
                shown.append(({"from": m[1].strip()}, body))
                body = []
                continue
            if len(row) == 1 and words.get(1) and row[1].bold:
                own = words[1]
            body += [a for _, x in typed if x.value not in (0, 1) for a in amounts(sheet_read.show(x.value, x.code))[:1]]
        values += len(body)
    results = [check_entry(ref, got, library, []) for ref, got in shown]
    out = rows_of(refs, results, library, ("text", "table", "from", "quote", "note"))
    return {"used": used, "refs": out, "open": loose if used else [], "values": values if used else 0, "total": len(out),
            "bad": sum(r["state"] in BAD for r in out), "problem": "", "line": 0}


def formulas(book: sheet_read.Workbook) -> dict:
    """{"count", "errors", "differ", "unknown", "hidden"}: lists of texts for the AI"""
    results, lost = Book(book.raw(), book.names).results()
    out = {"count": len(results) + len(lost), "errors": [], "differ": [], "unknown": [], "hidden": []}
    cells = {s.name: s.cells for s in book.sheets}
    for (s, r, c), v in results.items():
        cell, at = cells[s][r, c], f"{s}!{address(r, c)} {cells[s][r, c].formula}"
        if isinstance(v, Error):
            out["errors"].append(f"{at} gives {v}")
        elif cell.value is not None and not same(v, cell.value):
            out["differ"].append(f"{at}: the file says {sheet_read.plain(cell.value)}, the formula gives {sheet_read.plain(v)}")
        if odd := hidden(cell.formula):
            out["hidden"].append(f"{at}: {', '.join(odd)}")
    out["unknown"] = [f"{s}!{address(r, c)} {cells[s][r, c].formula}: {why}" for (s, r, c), why in lost.items()]
    return out


def report(path: Path, ws: Path) -> tuple[list[str], bool]:
    book = sheet_read.load(path)
    f, o = formulas(book), origins(book, Library(ws, None, path.parent))
    lines = [f"✗ {x}" for x in f["errors"]] + [f"✗ {x}" for x in f["differ"]]
    lines += [f"△ not worked out here: {x}" for x in f["unknown"][:10]]
    lines += [f"△ a number inside a formula, better as an input with a name: {x}" for x in f["hidden"][:10]]
    lines += [f"△ {complaint(r)}" for r in o["refs"] if r["state"] in BAD] + [f"△ no basis yet: {x['text']} (row {x['line']})" for x in o["open"]]
    if o["values"]:
        lines.append(f"△ {o['values']} numbers in tables have no origin (add `from` to the table)")
    lines.append(f"Formulas: {f['count']}, errors {len(f['errors'])}, different from the file {len(f['differ'])}, not worked out {len(f['unknown'])}")
    lines.append(f"Numbers: {o['total'] - o['bad']} of {o['total']} origins confirmed, {o['bad']} to look at, {len(o['open']) + bool(o['values'])} without an origin"
                 if o["used"] else "This workbook does not say where its numbers come from")
    return lines, not (f["errors"] or f["differ"] or o["bad"] or o["open"] or o["values"])


def screen(path: Path, ws: Path, allowed) -> dict:
    """What the viewer shows. `proof` is null when the workbook does not say where its numbers come from.
    `documents` are those that name its cells, with how many numbers no longer agree."""
    book = sheet_read.load(path)
    proof = origins(book, Library(ws, allowed, path.parent))
    return {**sheet_read.view(book), "proof": proof if proof["used"] else None, "documents": followers(path, ws, allowed)}


# ---- changing cells ---------------------------------------------------------

def target(book: sheet_read.Workbook, text: str) -> tuple[str, int, int]:
    """The cell of a name ("期間") or an address ("見積もり!B5", or "B5" on the first sheet)."""
    by_name = {k.casefold(): v for k, v in book.names.items()}
    ref = by_name.get(text.casefold(), text)
    try:
        [(kind, word)] = tokens(ref)
    except (Unsupported, ValueError):
        kind, word = "", ""
    if kind != "ref" or ":" in word:
        raise Refused(f"{text} is neither a name nor a cell (names: {', '.join(book.names) or 'none'})")
    sheet, r, c, _, _ = parse_ref(word, book.sheets[0].name)
    if sheet not in {s.name for s in book.sheets}:
        raise Refused(f"there is no sheet {sheet} (sheets: {', '.join(s.name for s in book.sheets)})")
    return sheet, r, c


def typed(text: str, before: sheet_read.Cell | None):
    """What a person types into a cell: 95,000 / 40% / 2026-04-01 / =B2*2 / words"""
    text = text.strip()
    if m := re.fullmatch(r"(-?[\d,]*\.?\d+)\s*([%％]?)", text):
        n = float(m[1].replace(",", ""))
        return n / 100 if m[2] else n
    if (m := re.fullmatch(r"(\d{4})[-/](\d{1,2})[-/](\d{1,2})", text)) and (before is None or not before.code or sheet_read.is_date(before.code)):
        return serial(dt.date(int(m[1]), int(m[2]), int(m[3])))
    return {"TRUE": True, "FALSE": False}.get(text.upper(), text or None)


def dependents(book: sheet_read.Workbook, changed: set[tuple[str, int, int]]) -> set[tuple[str, int, int]]:
    """The formula cells whose result may move, however long the chain."""
    reads = {}
    for s in book.sheets:
        for at, cell in s.cells.items():
            if cell.formula:
                one = sheet_read.Sheet(s.name, {at: cell})
                others = [sheet_read.Sheet(o.name, o.cells) if o is not s else None for o in book.sheets]
                reads[s.name, *at] = _reads(one, s, [o for o in others if o], book.names)
    out, grown = set(), True
    while grown:
        more = {k for k, used in reads.items() if k not in out and used & (changed | out)}
        out, grown = out | more, bool(more)
    return out


def _reads(one: sheet_read.Sheet, whole: sheet_read.Sheet, others: list[sheet_read.Sheet], names: dict[str, str]) -> set:
    (formula,) = [c.formula for c in one.cells.values()]
    by_name, out = {k.casefold(): v for k, v in names.items()}, set()
    sheets = {s.name: s.cells for s in (whole, *others)}
    try:
        words = tokens(formula[1:])
    except Unsupported:   # unreadable: it may read anything
        return {(n, *at) for n, cells in sheets.items() for at in cells}
    refs = [w for k, w in words if k == "ref"]
    for k, w in words:
        if k == "name" and w.casefold() in by_name:
            refs += [t for kind, t in tokens(by_name[w.casefold()].removeprefix("=")) if kind == "ref"]
    for ref in refs:
        sheet, r1, c1, r2, c2 = parse_ref(ref, whole.name)
        cells = sheets.get(sheet, {})
        if r1 == r2 and c1 == c2:
            out.add((sheet, r1, c1))
        else:
            out |= {(sheet, r, c) for r, c in cells if r1 <= r <= (r2 or r) and c1 <= c <= c2}
    return out


def change(path: Path, changes: dict[str, str]) -> tuple[bytes, list[str]]:
    """(the new file, what moved). Only the changed cells and the results that depend on them are written again."""
    book = sheet_read.load(path)
    cells = {s.name: s.cells for s in book.sheets}
    new = {}
    for name, text in changes.items():
        at = target(book, name)
        cell = cells[at[0]].get(at[1:])
        value = typed(text, cell)
        if cell and cell.formula and not (isinstance(value, str) and value.startswith("=")):
            raise Refused(f"{name} holds the formula {cell.formula}. Change the inputs it uses, or give a new formula")
        new[at] = value
    raw = book.raw()
    old, _ = Book(book.raw(), book.names).results()
    before = {(s, *at): cell.value for s, held in cells.items() for at, cell in held.items()}
    for (s, r, c), v in new.items():
        raw[s][r, c] = v
        cells[s][r, c] = sheet_read.Cell(v if not isinstance(v, str) or not v.startswith("=") else None, v if isinstance(v, str) and v.startswith("=") else "", getattr(cells[s].get((r, c)), "code", ""))
    moved = dependents(book, set(new)) | {k for k, v in new.items() if isinstance(v, str) and v.startswith("=")}
    results, lost = Book(raw, book.names).results()
    if stuck := sorted(moved & set(lost)):
        s, r, c = stuck[0]
        raise Refused(f"{s}!{address(r, c)} depends on it and cannot be worked out here ({lost[stuck[0]]}). Change it in Excel")
    for k in moved & set(old):
        if k not in new and before.get(k) is not None and not same(old[k], before[k]):
            raise Refused(f"{k[0]}!{address(*k[1:])} says {sheet_read.plain(before[k])} in the file, but its formula gives {sheet_read.plain(old[k])}. Open and save it in Excel first")
    if broken := [k for k in moved if isinstance(results[k], Error)]:
        s, r, c = broken[0]
        raise Refused(f"{s}!{address(r, c)} {cells[s][r, c].formula} would give {results[broken[0]]}")
    parts = {s.name: s.part for s in book.sheets}
    said = []
    for k in sorted(moved | set(new)):
        s, r, c = k
        now, code = results.get(k, new.get(k)), cells[s][r, c].code
        if not same(now, before.get(k)):
            said.append(f"{s}!{address(r, c)} {sheet_read.show(before.get(k), code) or '(empty)'} → {sheet_read.show(now, code) or '(empty)'}")
    return _write(path, parts, {k: (new.get(k), results.get(k), k in new) for k in moved | set(new)}), said


def _write(path: Path, parts: dict[str, str], values: dict[tuple, tuple]) -> bytes:
    from io import BytesIO
    out, by_part = BytesIO(), {}
    for (s, r, c), v in values.items():
        by_part.setdefault(parts[s], {})[address(r, c)] = v
    with zipfile.ZipFile(path) as z, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as w:
        chain = "xl/calcChain.xml"   # the order of calculation. Excel writes it again
        for item in z.infolist():
            data = z.read(item)
            if item.filename == chain:
                continue
            if item.filename in ("[Content_Types].xml", "xl/_rels/workbook.xml.rels"):
                data = re.sub(rb"<(?:Override|Relationship)\b[^>]*calcChain[^>]*/>", b"", data)
            if item.filename in by_part:
                data = _patch(data.decode("utf-8"), by_part[item.filename]).encode("utf-8")
            w.writestr(item, data)
    return out.getvalue()


def _patch(xml: str, cells: dict[str, tuple]) -> str:
    left = dict(cells)

    def swap(m):
        at = re.search(r'\br="([A-Z]+\d+)"', m[1])
        if not at or at[1] not in left:
            return m[0]
        value, result, is_new = left.pop(at[1])
        style = re.search(r'\bs="(\d+)"', m[1])
        formula = (re.search(r"<f\b[^>]*?(?:/>|>.*?</f>)", m[2] or "", re.S) or [""])[0]
        if is_new and re.search(r"<f\b[^>]*\bref=", formula):   # its text also serves the cells below
            raise Refused(f"{at[1]} shares its formula with other cells. Change it in Excel")
        s = int(style[1]) if style else 0
        return cell_xml(at[1], value, result, s) if is_new else cell_xml(at[1], result, None, s, formula)

    xml = re.sub(r"<c\b([^>]*?)(?:/>|>(.*?)</c>)", swap, xml, flags=re.S)
    if left:
        raise Refused(f"the cell {next(iter(left))} is empty in the file. Fill it in Excel, or make the workbook again")
    return xml


# ---- command line -----------------------------------------------------------

def font_of(ws: Path) -> str:
    try:
        import yaml
        return str(((yaml.safe_load((ws / "data/profile.yaml").read_text(encoding="utf-8")) or {}).get("preferences") or {}).get("office_font") or "Yu Gothic")
    except (OSError, ValueError, AttributeError):
        return "Yu Gothic"


def make(text: str, out: Path, ws: Path, overwrite: bool = False) -> list[str]:
    import yaml
    if out.suffix.lower() != ".xlsx":
        raise BadSpec("the file name must end in .xlsx")
    if out.exists() and not overwrite:
        raise Refused(f"{out.name} is already there. A person may have edited it: use `sheet set` for values, or --overwrite when replacing it is fine")
    try:
        spec = yaml.safe_load(text)
    except yaml.YAMLError as ex:
        raise BadSpec(f"the YAML cannot be read: {' '.join(str(ex).split())}") from None
    maker = Maker(spec, font_of(ws))
    data = maker.build()
    ready(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    return [f"△ {w}" for w in dict.fromkeys(maker.warnings)]


def ready(path: Path):
    if (path.parent / f"~${path.name}").exists():
        raise Refused(f"{path.name} is open in Excel. Close it first")


def keep(path: Path, ws: Path) -> Path:
    """A copy of the file before a change"""
    to = ws / ".bridge" / "sheet-backup" / f"{path.stem}-{dt.datetime.now():%Y%m%d-%H%M%S}{path.suffix}"
    to.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(path, to)
    for old in sorted(to.parent.glob("*.xls*"), key=lambda p: p.stat().st_mtime)[:-30]:
        old.unlink()
    return to


def cli(args: list[str], ws: Path) -> int:
    act, rest = (args[0] if args else ""), args[1:]
    try:
        if act == "make" and len(rest) >= 2:
            text = sys.stdin.read() if rest[0] == "-" else Path(rest[0]).expanduser().read_text(encoding="utf-8")
            out = Path(rest[1]).expanduser().resolve()
            print("\n".join([*make(text, out, ws, "--overwrite" in rest), str(out), *report(out, ws)[0]]))
            return 0
        path = Path(rest[0]).expanduser().resolve() if rest else Path()
        if act in ("show", "set", "check") and rest and not path.is_file():
            print(f"ありません: {path}")
            return 1
        if act == "show" and rest:
            print(sheet_read.report(path, rest[rest.index("--sheet") + 1] if "--sheet" in rest[:-1] else ""))
            return 0
        if act == "check" and rest:
            lines, fine = report(path, ws)
            print("\n".join(lines))
            return 0 if fine else 1
        if act == "set" and len(rest) > 1 and all("=" in x for x in rest[1:]):
            ready(path)
            data, moved = change(path, dict(x.split("=", 1) for x in rest[1:]))
            kept = keep(path, ws)
            path.write_bytes(data)
            print("\n".join([*moved, f"{path}", f"before the change: {kept}"]))
            if behind := [x for x in followers(path, ws) if x["moved"]]:
                print("\n".join([f"Documents with the old numbers (bring them up to date: `doc sync {path.name}`):", *(f"  {x['path']}: {x['moved']} to change" for x in behind)]))
            return 0
    except (BadSpec, Refused, RuntimeError, OSError) as ex:
        print(f"✗ {ex}")
        return 1
    print(__doc__)
    return 2
