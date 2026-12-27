"""Builds an Excel file with live formulas from a short description (YAML). The way to write it is in skills-global/doc-writing/sheets.md.

  title: 試行の費用
  sheets:
    - name: 見積もり
      note: 黄色のセルを変えると、下の金額が変わります
      blocks:
        - inputs:
            - {name: 期間, value: 3, unit: か月, from: 定例の記録.md, quote: "期間は1月から3月の3か月"}
            - {name: 上限, value: 600000, unit: 円, note: 部長会にかける額}
        - table: 費用
          columns: [項目, {name: 単価, unit: 円}, 数量, {name: 金額, unit: 円, formula: "=[単価]*[数量]"}]
          rows:
            - [利用料, 90000, "=期間"]
            - [初期の設定, 180000, 1]
          total: {金額: sum}
          from: 費用の見積もり.xlsx
        - checks:
            - {name: 上限に収まる, formula: "=費用[合計,金額]<=上限"}

Formulas name columns and inputs, never cell addresses, so a line more or less cannot make them point to the wrong place:
[単価] the same row, 前[残高] the row above, 左 the cell to the left, 費用[金額] the whole column, 費用[利用料,金額] one cell, 期間 an input.
Every formula is worked out here (sheet_calc.py) before anything is saved. An error stops it.
"""
from __future__ import annotations

import datetime as dt
import math
import re
import unicodedata
import zipfile
from dataclasses import dataclass, field
from io import BytesIO
from xml.sax.saxutils import escape, quoteattr

from sheet_calc import Book, Circular, Error, Unsupported, address, column_letters, hidden, parse_ref, quoted, serial, tokens

NAMES = re.compile(r"[^\W\d]\w*")
BLOCKS = ("inputs", "table", "checks", "text")
FOLD = {"sum": "SUM", "average": "AVERAGE", "max": "MAX", "min": "MIN", "count": "COUNT", "合計": "SUM", "平均": "AVERAGE", "最大": "MAX", "最小": "MIN"}
CURRENCY = "¥￥$€£"
WORDS = {
    True: {"input": "前提", "value": "値", "basis": "根拠", "check": "確認", "result": "結果", "ok": "OK", "no": "要確認", "total": "合計", "from": "出どころ: "},
    False: {"input": "Input", "value": "Value", "basis": "Basis", "check": "Check", "result": "Result", "ok": "OK", "no": "Check this", "total": "Total", "from": "Source: "},
}


class BadSpec(ValueError):
    """The description cannot become a workbook. The message tells what to change."""


@dataclass
class Look:
    """How a cell looks. Equal looks share one style in the file."""
    code: str = ""
    bold: bool = False
    size: float = 10.5
    color: str = "1A1A1A"
    fill: str = ""
    top: str = ""      # border color
    bottom: str = ""
    align: str = ""
    wrap: bool = False

    def key(self) -> tuple:
        return tuple(self.__dict__.values())


@dataclass
class Put:
    value: object
    look: Look
    unit: str | None = None     # its number format is chosen when the results are known
    digits: int | None = None
    group: int = 0              # cells of one column show the same decimals
    wide: bool = True           # counts for the width of its column
    exact: bool = False         # a typed input: a rate of 159.1 must not look like 159


@dataclass
class Table:
    sheet: str
    columns: list[str]
    first: int = 0
    last: int = 0
    rows: dict[str, int] = field(default_factory=dict)   # first cell -> row
    twice: set[str] = field(default_factory=set)


INK, SUB, LINE, HEAD, ACCENT, INPUT, INPUT_INK = "1A1A1A", "666666", "D9D9D6", "E9EEF4", "2F5D8A", "FFF8DC", "1F4FA3"


DAYS = ("date", "日付", "month", "年月")


class Maker:
    def __init__(self, spec: dict, font: str = "Yu Gothic"):
        if not isinstance(spec, dict):
            raise BadSpec("the description must be a mapping with `sheets`")
        self.spec, self.font = spec, font
        self.title = str(spec.get("title") or "").strip()
        self.sheets = spec.get("sheets") or [{k: v for k, v in spec.items() if k != "title"}]
        self.words = WORDS[bool(re.search(r"[぀-ヿ一-鿿]", str(spec)))]
        self.cells: dict[str, dict[tuple[int, int], Put]] = {}
        self.names: dict[str, str] = {}       # input -> address
        self.tables: dict[str, Table] = {}
        self.plans: list[tuple] = []          # formulas wait until every name is known
        self.freeze: dict[str, int] = {}
        self.checks: dict[str, list[tuple[int, int]]] = {}
        self.warnings: list[str] = []
        self.group = 0

    # ---- layout

    def build(self) -> bytes:
        if not isinstance(self.sheets, list) or not self.sheets:
            raise BadSpec("`sheets` must be a list with at least one sheet")
        for i, sheet in enumerate(self.sheets, 1):
            self.lay_out(sheet, i)
        for name, at, formula, table in self.plans:
            self.cells[name][at].value = self.compile(formula, name, at, table)
        self.results = self.work_out()
        self.dates()
        self.formats()
        return self.write()

    def lay_out(self, sheet: dict, n: int):
        if not isinstance(sheet, dict) or not isinstance(sheet.get("blocks"), list):
            raise BadSpec(f"sheet {n} needs `blocks`, a list of {', '.join(BLOCKS)}")
        name = str(sheet.get("name") or f"Sheet{n}").strip()
        if len(name) > 31 or re.search(r"[\[\]:*?/\\]", name) or name.startswith("'") or name.casefold() in (s.casefold() for s in self.cells):
            raise BadSpec(f"the sheet name {name!r} is taken, longer than 31 letters, or has one of []:*?/\\")
        self.cells[name], self.checks[name], self.sheet, self.row = {}, [], name, 1
        title = str(sheet.get("title") or (self.title if n == 1 else "") or "").strip()
        if title:
            self.put(1, title, Look(bold=True, size=16), wide=False)
            self.row += 1
        if sheet.get("note"):
            self.put(1, str(sheet["note"]), Look(color=SUB), wide=False)
            self.row += 1
        for block in sheet["blocks"]:
            kind = next((k for k in BLOCKS if isinstance(block, dict) and k in block), None)
            if not kind:
                raise BadSpec(f"a block of {name!r} is none of {', '.join(BLOCKS)}")
            self.row += self.row > 1
            getattr(self, "lay_" + kind)(block)

    def put(self, col: int, value, look: Look, row: int | None = None, **more) -> tuple[int, int]:
        at = (row or self.row, col)
        self.cells[self.sheet][at] = Put(value, look, **more)
        return at

    def formula(self, at: tuple[int, int], text: str, table: Table | None = None):
        self.plans.append((self.sheet, at, text, table))

    def headline(self, text):
        if text:
            self.put(1, str(text), Look(bold=True, size=12), wide=False)
            self.row += 1

    def header(self, names: list[str], right: set[int] = frozenset()):
        for i, text in enumerate(names, 1):
            self.put(i, text, Look(bold=True, fill=HEAD, top=ACCENT, bottom=LINE, align="right" if i in right else "", wrap=True))
        self.row += 1

    def lay_text(self, block: dict):
        for line in str(block["text"]).strip().splitlines():
            self.put(1, line, Look(), wide=False)
            self.row += 1

    def lay_inputs(self, block: dict):
        rows = block["inputs"]
        if not isinstance(rows, list) or not all(isinstance(r, dict) and r.get("name") and "value" in r for r in rows):
            raise BadSpec("each of `inputs` needs a name and a value")
        self.headline(block.get("title"))
        basis = any(r.get("from") or r.get("quote") or r.get("note") for r in rows)
        self.header([self.words["input"], self.words["value"], *([self.words["basis"]] if basis else [])], {2})
        for i, r in enumerate(rows):
            name, line = str(r["name"]).strip(), ACCENT if i == len(rows) - 1 else LINE
            if not NAMES.fullmatch(name) or re.fullmatch(r"[a-z]{1,3}\d+|r\d*(c\d*)?|c\d*|true|false", name, re.I) or name.casefold() in (x.casefold() for x in self.names):
                raise BadSpec(f"the input name {name!r} is taken or cannot be a name in Excel: use letters and digits without spaces, and show other words with `label`")
            self.put(1, str(r.get("label") or name), Look(bottom=line))
            value, unit = self.value(r["value"], r.get("unit"), name)
            is_formula = isinstance(value, str) and value.startswith("=")
            self.group += 1
            at = self.put(2, value, Look(bottom=line, align="right", **({} if is_formula else {"fill": INPUT, "color": INPUT_INK})), unit=unit, digits=r.get("digits"), group=self.group, exact=not is_formula)
            if is_formula:
                self.formula(at, value)
            if basis:
                self.put(3, self.basis(r), Look(color=SUB, bottom=line), wide=False)
                if not (r.get("from") or r.get("note") or is_formula):
                    self.warnings.append(f"the input {name} has no `from` or `note`")
            self.names[name] = f"{quoted(self.sheet)}!{address(*at, fixed=True)}"
            self.row += 1

    def basis(self, r: dict) -> str:
        source, quote, note = (str(r.get(k) or "").strip() for k in ("from", "quote", "note"))
        if source.startswith(("/", "~")) or re.match(r"[A-Za-z]:[\\/]", source):
            raise BadSpec(f"`from` is seen by everyone who gets the file: write it from the folder of the workbook, not {source!r}")
        return (source + (f"「{quote}」" if quote else "") + (f" {note}" if note else "")) if source else note

    def lay_table(self, block: dict):
        key, columns = str(block["table"]).strip(), [c if isinstance(c, dict) else {"name": c} for c in block.get("columns") or []]
        names, rows = [str(c.get("name") or "").strip() for c in columns], block.get("rows") or []
        if not NAMES.fullmatch(key) or key in self.tables:
            raise BadSpec(f"the table name {key!r} is taken or has spaces or symbols; show other words with `title`")
        if not names or not all(names) or len(set(names)) < len(names) or any(re.search(r"[\[\],]", n) for n in names):
            raise BadSpec(f"the columns of {key} need different names without [ ] and commas")
        if not rows:
            raise BadSpec(f"the table {key} has no rows")
        table = self.tables[key] = Table(self.sheet, names)
        self.headline(block.get("title", key))
        head, groups = self.row, []
        for _ in columns:
            self.group += 1
            groups.append(self.group)
        self.header(names)
        table.first, table.last = self.row, self.row + len(rows) - 1
        total = block.get("total") or {}
        if not isinstance(total, dict) or not set(total) <= {*names, "label"}:
            raise BadSpec(f"`total` of {key} maps column names to sum, average, max, min or a formula")
        for n, row in enumerate(rows):
            if isinstance(row, dict):
                if extra := set(row) - set(names):
                    raise BadSpec(f"a row of {key} has unknown columns: {', '.join(map(str, extra))}")
                row = [row.get(c) for c in names]
            if len(row) > len(names):
                raise BadSpec(f"row {n + 1} of {key} has {len(row)} cells for {len(names)} columns")
            values = [v if v is not None else c.get("formula") for v, c in zip([*row, *[None] * (len(names) - len(row))], columns)]
            self.table_row(table, columns, groups, values, bottom=ACCENT if n == len(rows) - 1 and not total else LINE)
            label = str(values[0])
            if label in table.rows:
                table.twice.add(label)
            table.rows.setdefault(label, self.row - 1)
        if total:
            label = str(total.get("label") or self.words["total"])
            values = [label if i == 0 and names[0] not in total else None for i in range(len(names))]
            for i, c in enumerate(names):
                if c in total:
                    how = str(total[c])
                    if not how.startswith("=") and how.lower() not in FOLD:
                        raise BadSpec(f"`total` of {key}: {how!r} is not sum, average, max, min, count or a formula")
                    values[i] = how if how.startswith("=") else f"={FOLD[how.lower()]}({key}[{c}])"
            self.table_row(table, columns, groups, values, bottom=ACCENT, bold=True, top=ACCENT)
            table.rows.setdefault(label, self.row - 1)
        # A column of numbers has its name on the right, too
        for i in range(len(names)):
            cells = [self.cells[self.sheet][r, i + 1] for r in range(table.first, table.last + 1) if (r, i + 1) in self.cells[self.sheet]]
            if cells and all(c.unit is not None for c in cells):
                self.cells[self.sheet][head, i + 1].look.align = "right"
        source = self.basis({k: block.get(k) for k in ("from", "note")})
        if source:
            self.put(1, (self.words["from"] if block.get("from") else "") + source, Look(color=SUB, size=9), wide=False)
            self.row += 1
        if len(rows) > 15 and head <= 8 and self.sheet not in self.freeze:
            self.freeze[self.sheet] = head

    def table_row(self, table: Table, columns: list[dict], groups: list[int], values: list, **look):
        for i, (raw, c) in enumerate(zip(values, columns), 1):
            value, unit = self.value(raw, c.get("unit"), c["name"])
            is_formula = isinstance(value, str) and value.startswith("=")
            number = is_formula or isinstance(value, (int, float)) and not isinstance(value, bool)
            typed = number and not is_formula
            at = self.put(i, value, Look(wrap=not number, align="right" if number else "", **look, **({"color": INPUT_INK} if typed else {})),
                          unit=unit if number else None, digits=c.get("digits"), group=groups[i - 1])
            if is_formula:
                self.formula(at, value, table)
        self.row += 1

    def lay_checks(self, block: dict):
        rows = block["checks"]
        if not isinstance(rows, list) or not all(isinstance(r, dict) and r.get("name") and str(r.get("formula") or "").startswith("=") for r in rows):
            raise BadSpec("each of `checks` needs a name and a formula that is true when all is well")
        self.headline(block.get("title"))
        self.header([self.words["check"], self.words["result"]])
        for i, r in enumerate(rows):
            line = ACCENT if i == len(rows) - 1 else LINE
            self.put(1, str(r["name"]), Look(bottom=line))
            at = self.put(2, None, Look(bottom=line, bold=True))
            self.formula(at, f'=IF({str(r["formula"])[1:]},"{self.words["ok"]}","{self.words["no"]}")')
            self.checks[self.sheet].append(at)
            self.row += 1

    def value(self, v, unit, where: str) -> tuple[object, str]:
        """(what goes into the cell, its unit)"""
        unit = str(unit or "")
        if isinstance(v, (dt.date, dt.datetime)):
            return serial(v.date() if isinstance(v, dt.datetime) else v), unit or "date"
        if isinstance(v, str):
            v = v.strip()
            if m := re.fullmatch(r"(-?[\d,]*\.?\d+)\s*[%％]", v):
                return float(m[1].replace(",", "")) / 100, unit or "%"
            if unit and re.fullmatch(r"-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?", v):
                return float(v.replace(",", "")), unit
            if unit in ("date", "month") and re.fullmatch(r"\d{4}-\d{1,2}(-\d{1,2})?", v):
                y, m, d = (*map(int, v.split("-")), 1)[:3]
                return serial(dt.date(y, m, d)), unit
        if isinstance(v, (dict, list)):
            raise BadSpec(f"{where} holds a {type(v).__name__}, not one value")
        if unit in ("%", "％") and isinstance(v, (int, float)) and not isinstance(v, bool) and abs(v) > 1.5:
            self.warnings.append(f"{where}: {v} with the unit % is {v * 100:g}%. Write 0.4 or \"40%\" for forty percent")
        return v, unit

    # ---- formulas

    def compile(self, text: str, sheet: str, at: tuple[int, int], table: Table | None) -> str:
        """Names to cell addresses"""
        row, col = at
        where = f"{sheet}!{address(row, col)} {text}"

        def cell(name: str, r: int) -> str:
            if not table or name not in table.columns:
                raise BadSpec(f"{where}: there is no column [{name}]" + (f" (columns: {', '.join(table.columns)})" if table else " here: write 表の名前[列]"))
            return address(r, table.columns.index(name) + 1)

        def swap(m) -> str:
            if m["text"]:
                return m["text"]
            if m["left"]:
                if col < 2:
                    raise BadSpec(f"{where}: nothing stands to the left of the first column")
                return address(row, col - 1)
            owner, inside = m["owner"], m["inside"]
            if not owner:
                return cell(inside, row)
            if owner in ("前", "prev") and owner not in self.tables:
                if table and row == table.first:
                    raise BadSpec(f"{where}: the first row has no row above. Give this cell its own value or formula")
                return cell(inside, row - 1)
            other = self.tables.get(owner)
            if not other:
                raise BadSpec(f"{where}: there is no table {owner} (tables: {', '.join(self.tables) or 'none'})")
            line, _, name = inside.rpartition(",")
            line, name = line.strip(), name.strip()
            if name not in other.columns:
                raise BadSpec(f"{where}: {owner} has no column {name} (columns: {', '.join(other.columns)})")
            c, prefix = other.columns.index(name) + 1, "" if other.sheet == sheet else quoted(other.sheet) + "!"
            if not line:
                return f"{prefix}{address(other.first, c, True)}:{address(other.last, c, True)}"
            if line not in other.rows or line in other.twice:
                raise BadSpec(f"{where}: {owner} has {'several rows' if line in other.twice else 'no row'} {line}")
            return prefix + address(other.rows[line], c, True)

        plain = SPECIAL.sub(lambda m: m["text"] or "0", text)
        try:
            for kind, word in tokens(plain.removeprefix("=")):
                if kind == "ref":
                    raise BadSpec(f"{where}: {word} is a cell address. Use names, so that the formula stays right when rows move")
                if kind == "name" and word.casefold() not in {"true", "false", *(n.casefold() for n in self.names)}:
                    raise BadSpec(f"{where}: {word} is not an input (inputs: {', '.join(self.names) or 'none'}). A column is written [{word}], text in quotes")
            for word in hidden(plain):
                self.warnings.append(f"{where}: the number {word} is hidden in the formula. Give it a name in `inputs`")
        except Unsupported as ex:
            raise BadSpec(f"{where}: {ex}") from None
        return SPECIAL.sub(swap, text)

    def work_out(self) -> dict:
        self.book = Book({s: {k: p.value for k, p in cells.items() if p.value is not None} for s, cells in self.cells.items()}, self.names)
        results, lost = self.book.results()
        bad = [f"{s}!{address(r, c)} {self.cells[s][r, c].value}: {why}" for (s, r, c), why in lost.items()]
        bad += [f"{s}!{address(r, c)} {self.cells[s][r, c].value} gives {v}" for (s, r, c), v in results.items() if isinstance(v, Error)]
        if bad:
            raise BadSpec("\n".join(bad[:12]) + (f"\n… and {len(bad) - 12} more" if len(bad) > 12 else ""))
        return results

    def shown(self, sheet: str, at: tuple[int, int]):
        put = self.cells[sheet][at]
        return self.results.get((sheet, *at), put.value)

    def dates(self):
        """A formula that gives a day is shown as a day: =開始月, =[開始]+7, =EDATE(前[月],1)"""
        waiting = [(s, p) for s, cells in self.cells.items() for p in cells.values() if p.unit == "" and isinstance(p.value, str) and p.value.startswith("=")]
        while found := [(p, unit) for s, p in waiting if (unit := self.date_unit(s, p.value))]:
            # A chain takes the format of its start. Without one, EDATE(...) gives a plain date
            for p, unit in [x for x in found if x[1] != "?"] or [(found[0][0], "date")]:
                p.unit = unit
            waiting = [(s, p) for s, p in waiting if p.unit == ""]

    def date_unit(self, sheet: str, formula: str) -> str:
        def unit(kind: str, word: str) -> str:
            ref = self.names.get(word, "") if kind == "name" else word if kind == "ref" and ":" not in word else ""
            if not ref:
                return ""
            name, r, c, *_ = parse_ref(ref, sheet)
            put = self.cells.get(name, {}).get((r, c))
            return put.unit if put and put.unit in DAYS else ""
        items = [t for t in tokens(formula[1:]) if t[0] != "space"]
        kinds = [unit(*t) for t in items]
        if items[0][0] == "func" and items[0][1].upper() in ("DATE", "EDATE", "EOMONTH"):
            depth, ends = 0, []
            for i, (_, word) in enumerate(items):
                depth += (word == "(") - (word == ")")
                if word == ")" and not depth:
                    ends.append(i)
            return (next(filter(None, kinds), "") or "?") if ends[:1] == [len(items) - 1] else ""
        return kinds[0] if len(items) == 1 or len(items) == 3 and items[1][1] in ("+", "-") and not kinds[2] else ""

    def formats(self):
        """One number format for each column: as many decimals as its numbers need, at most two (one for %).
        Yen have none, but an input shows every digit that was typed, up to four."""
        need: dict[int, int] = {}
        for sheet, cells in self.cells.items():
            for at, put in cells.items():
                v = self.shown(sheet, at)
                if put.unit is None or isinstance(v, (str, bool)) or v is None:
                    continue
                v, most = (v * 100, 1) if put.unit in ("%", "％") else (v, 2)
                most = 4 if put.exact else most
                digits = next((d for d in range(most) if math.isclose(round(v, d), v, rel_tol=1e-9, abs_tol=1e-9)), most)
                need[put.group] = max(need.get(put.group, 0), digits if put.exact or put.unit not in ("円", "¥", "￥") else 0)
        for sheet, cells in self.cells.items():
            for at, put in cells.items():
                if put.unit is not None and not isinstance(self.shown(sheet, at), (str, bool)):
                    put.look.code = number_format(put.unit, need.get(put.group, 0) if put.digits is None else int(put.digits))
                elif put.unit is not None:
                    put.look.align = ""

    # ---- the file

    def write(self) -> bytes:
        self.looks: dict[tuple, tuple[int, Look]] = {}
        self.style(Look())
        parts = {f"xl/worksheets/sheet{i}.xml": self.sheet_xml(name) for i, name in enumerate(self.cells, 1)}
        parts["xl/styles.xml"] = self.styles_xml()
        count = len(self.cells)
        names = "".join(f"<definedName name={quoteattr(k)}>{escape(v)}</definedName>" for k, v in sorted(self.names.items()))
        rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        parts["xl/workbook.xml"] = (
            f'<workbook xmlns="{MAIN}" xmlns:r="{rel}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>'
            + "".join(f'<sheet name={quoteattr(n)} sheetId="{i}" r:id="rId{i}"/>' for i, n in enumerate(self.cells, 1))
            + f"</sheets>{f'<definedNames>{names}</definedNames>' if names else ''}<calcPr calcId=\"191029\" fullCalcOnLoad=\"1\"/></workbook>")
        package = "http://schemas.openxmlformats.org/package/2006/"
        parts["xl/_rels/workbook.xml.rels"] = f'<Relationships xmlns="{package}relationships">' + "".join(
            f'<Relationship Id="rId{i}" Type="{rel}/worksheet" Target="worksheets/sheet{i}.xml"/>' for i in range(1, count + 1)
        ) + f'<Relationship Id="rId{count + 1}" Type="{rel}/styles" Target="styles.xml"/></Relationships>'
        parts["docProps/core.xml"] = (
            f'<cp:coreProperties xmlns:cp="{package}metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">'
            f"<dc:title>{clean(self.title)}</dc:title><dc:creator>DayShirube</dc:creator></cp:coreProperties>")
        parts["_rels/.rels"] = (f'<Relationships xmlns="{package}relationships"><Relationship Id="rId1" Type="{rel}/officeDocument" Target="xl/workbook.xml"/>'
                                f'<Relationship Id="rId2" Type="{package}relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>')
        kinds = {"xl/workbook.xml": "sheet.main", "xl/styles.xml": "styles", **{p: "worksheet" for p in parts if "/sheet" in p}}
        types = (f'<Types xmlns="{package}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                 '<Default Extension="xml" ContentType="application/xml"/>'
                 + "".join(f'<Override PartName="/{p}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.{k}+xml"/>' for p, k in kinds.items())
                 + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>')
        out = BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
            for path, xml in {"[Content_Types].xml": types, **parts}.items():
                z.writestr(path, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + xml)
        return out.getvalue()

    def style(self, look: Look) -> int:
        return self.looks.setdefault(look.key(), (len(self.looks), look))[0]

    def widths(self, name: str) -> dict[int, float]:
        """Wide enough for what a cell shows. Full-width letters take two places."""
        import sheet_read
        out: dict[int, float] = {}
        for (r, c), put in self.cells[name].items():
            text = sheet_read.show(self.shown(name, (r, c)), put.look.code)
            if put.wide and text:
                size = max(sum(2 if unicodedata.east_asian_width(x) in "WFA" else 1.1 for x in line) for line in text.splitlines())
                out[c] = max(out.get(c, 9), min(44, size * (1.12 if put.look.bold else 1.05) + 3))
        return out

    def sheet_xml(self, name: str) -> str:
        cells, widths = self.cells[name], self.widths(name)
        rows: dict[int, list[str]] = {}
        for (r, c), put in sorted(cells.items()):
            rows.setdefault(r, []).append(cell_xml(address(r, c), put.value, self.results.get((name, r, c)), self.style(put.look)))
        frozen = self.freeze.get(name)
        pane = f'<pane ySplit="{frozen}" topLeftCell="A{frozen + 1}" activePane="bottomLeft" state="frozen"/>' if frozen else ""
        wide = sum(widths.values()) > 95
        marks = "".join(
            f'<conditionalFormatting sqref="{address(*at)}"><cfRule type="cellIs" dxfId="0" priority="{2 * i + 1}" operator="equal"><formula>"{self.words["no"]}"</formula></cfRule>'
            f'<cfRule type="cellIs" dxfId="1" priority="{2 * i + 2}" operator="equal"><formula>"{self.words["ok"]}"</formula></cfRule></conditionalFormatting>'
            for i, at in enumerate(self.checks[name]))
        return (
            f'<worksheet xmlns="{MAIN}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'
            f'<sheetViews><sheetView showGridLines="0" workbookViewId="0"{" tabSelected=" + chr(34) + "1" + chr(34) if name == next(iter(self.cells)) else ""}>{pane}</sheetView></sheetViews>'
            '<sheetFormatPr defaultRowHeight="18.75"/>'
            + ("<cols>" + "".join(f'<col min="{c}" max="{c}" width="{w:.1f}" customWidth="1"/>' for c, w in sorted(widths.items())) + "</cols>" if widths else "")
            + "<sheetData>" + "".join(f'<row r="{r}">{"".join(x)}</row>' for r, x in rows.items()) + "</sheetData>" + marks
            + '<pageMargins left="0.6" right="0.6" top="0.7" bottom="0.7" header="0.3" footer="0.3"/>'
            f'<pageSetup paperSize="9" orientation="{"landscape" if wide else "portrait"}" fitToWidth="1" fitToHeight="0"/>'
            "<headerFooter><oddFooter>&amp;C&amp;P / &amp;N</oddFooter></headerFooter></worksheet>")

    def styles_xml(self) -> str:
        fonts, fills, borders, codes, xfs = {}, {None: 0, "gray125": 1}, {("", ""): 0}, {}, []
        for _, look in self.looks.values():
            font = fonts.setdefault((look.bold, look.size, look.color), len(fonts))
            fill = fills.setdefault(look.fill or None, len(fills))
            border = borders.setdefault((look.top, look.bottom), len(borders))
            code = codes.setdefault(look.code, 164 + len(codes)) if look.code else 0
            align = f'<alignment vertical="center"{f" horizontal={chr(34)}{look.align}{chr(34)}" if look.align else ""}{" wrapText=" + chr(34) + "1" + chr(34) if look.wrap else ""}/>'
            xfs.append(f'<xf numFmtId="{code}" fontId="{font}" fillId="{fill}" borderId="{border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">{align}</xf>')

        def edge(tag, color):
            return f'<{tag} style="thin"><color rgb="FF{color}"/></{tag}>' if color else f"<{tag}/>"
        font_xml = "".join(f'<font>{"<b/>" if b else ""}<sz val="{size:g}"/><color rgb="FF{color}"/><name val={quoteattr(self.font)}/></font>' for b, size, color in fonts)
        fill_xml = '<fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' + "".join(
            f'<fill><patternFill patternType="solid"><fgColor rgb="FF{f}"/><bgColor indexed="64"/></patternFill></fill>' for f in list(fills)[2:])
        border_xml = "".join(f"<border><left/><right/>{edge('top', t)}{edge('bottom', b)}<diagonal/></border>" for t, b in borders)
        code_xml = "".join(f"<numFmt numFmtId=\"{i}\" formatCode={quoteattr(c)}/>" for c, i in codes.items())
        dxf = "".join(f'<dxf><font><b/><color rgb="FF{ink}"/></font><fill><patternFill><bgColor rgb="FF{fill}"/></patternFill></fill></dxf>'
                      for ink, fill in (("B83A3A", "FBEEEE"), ("2E7D4F", "ECF6F0")))
        return (f'<styleSheet xmlns="{MAIN}">' + (f'<numFmts count="{len(codes)}">{code_xml}</numFmts>' if codes else "")
                + f'<fonts count="{len(fonts)}">{font_xml}</fonts><fills count="{len(fills)}">{fill_xml}</fills><borders count="{len(borders)}">{border_xml}</borders>'
                '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
                f'<cellXfs count="{len(xfs)}">{"".join(xfs)}</cellXfs>'
                '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
                f'<dxfs count="2">{dxf}</dxfs></styleSheet>')


MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
SPECIAL = re.compile(r'(?P<text>"(?:[^"]|"")*")|(?P<owner>[^\W\d]\w*)?\[(?P<inside>[^\[\]]+)\]|(?<!\w)(?P<left>左|left)(?![\w(\[])')


def number_format(unit: str, digits: int = 0) -> str:
    tail = "." + "0" * digits if digits else ""
    if unit in ("%", "％"):
        return f"0{tail}%"
    if unit in ("date", "日付"):
        return "yyyy/m/d"
    if unit in ("month", "年月"):
        return 'yyyy"年"m"月"' if unit == "年月" else "yyyy/m"
    if unit in ("plain", "番号"):
        return "0"
    if unit and unit in CURRENCY:
        return f'"{unit}"#,##0{tail}'
    return f"#,##0{tail}" + ('"' + unit.replace('"', "") + '"' if unit else "")


def clean(text) -> str:
    return escape(re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f￾￿]", "", str(text)))


def number_text(v: float) -> str:
    return repr(int(v)) if v == int(v) and abs(v) < 1e15 else repr(float(v))


def cell_xml(at: str, value, result=None, style: int = 0, formula: str = "") -> str:
    """A cell as it stands in the file. `formula` is its <f> element when it is already there."""
    head = f'<c r="{at}"' + (f' s="{style}"' if style else "")
    if isinstance(value, str) and value.startswith("="):
        formula, value = f"<f>{clean(value[1:])}</f>", result
    if value is None:
        return f"{head}>{formula}</c>" if formula else head + "/>"
    if isinstance(value, bool):
        return f'{head} t="b">{formula}<v>{int(value)}</v></c>'
    if isinstance(value, Error):
        return f'{head} t="e">{formula}<v>{value}</v></c>'
    if isinstance(value, (int, float)):
        return f"{head}>{formula}<v>{number_text(value)}</v></c>"
    if formula:
        return f'{head} t="str">{formula}<v>{clean(value)}</v></c>'
    return f'{head} t="inlineStr"><is><t xml:space="preserve">{clean(value)}</t></is></c>'
