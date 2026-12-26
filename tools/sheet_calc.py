"""Works out Excel formulas without Excel.

A workbook made here carries the results of its formulas, so the screen, the document check and other apps can show them before Excel opens
the file. Only the functions in FUNCTIONS are known. Another one raises Unsupported: no result is better than a wrong one.
Values are float, str, bool, None (an empty cell) or an Error.
"""
from __future__ import annotations

import datetime as dt
import math
import re
import sys
from decimal import ROUND_CEILING, ROUND_DOWN, ROUND_FLOOR, ROUND_HALF_UP, ROUND_UP, Decimal

SHEET = r"(?:(?:'(?:[^']|'')+'|[^\W\d][\w.]*)!)?"
CELL = r"\$?[A-Z]{1,3}\$?[1-9]\d{0,6}"
TOKEN = re.compile("|".join(f"(?P<{k}>{v})" for k, v in {
    "space": r"\s+",
    "text": r'"(?:[^"]|"")*"',
    "error": r"#(?:DIV/0!|N/A|REF!|VALUE!|NAME\?|NUM!|NULL!)",
    "ref": rf"{SHEET}(?:{CELL}(?::{CELL})?|\$?[A-Z]{{1,3}}:\$?[A-Z]{{1,3}})(?![\w(.!])",
    "number": r"(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?",
    "func": r"[A-Za-z_][A-Za-z0-9_.]*(?=\()",
    "name": r"[^\W\d][\w.]*",
    "op": r"<>|<=|>=|[-+*/^&=<>%(),]",
}.items()))
PART = re.compile(r"(\$?)([A-Z]{1,3})(\$?)(\d+)")
EPOCH = dt.date(1899, 12, 30)


class Unsupported(ValueError):
    """The formula uses something this file does not know."""


class Circular(ValueError):
    """A cell needs its own result."""


class Error:
    """#DIV/0! and the like: a value that spreads through formulas."""

    def __init__(self, code: str):
        self.code = code

    def __repr__(self):
        return self.code

    def __eq__(self, other):
        return isinstance(other, Error) and other.code == self.code

    def __hash__(self):
        return hash(self.code)


DIV0, VALUE, NA, NUM, REF, NAME = (Error(x) for x in ("#DIV/0!", "#VALUE!", "#N/A", "#NUM!", "#REF!", "#NAME?"))


class Failed(Exception):
    def __init__(self, error: Error):
        self.error = error


# ---- addresses --------------------------------------------------------------

def column_number(letters: str) -> int:
    n = 0
    for c in letters:
        n = n * 26 + ord(c) - 64
    return n


def column_letters(n: int) -> str:
    out = ""
    while n:
        n, r = divmod(n - 1, 26)
        out = chr(65 + r) + out
    return out


def address(row: int, col: int, fixed: bool = False) -> str:
    return f"${column_letters(col)}${row}" if fixed else f"{column_letters(col)}{row}"


def quoted(sheet: str) -> str:
    """A sheet name as it stands before "!" in a formula."""
    return sheet if re.fullmatch(r"[^\W\d]\w*", sheet) and not PART.fullmatch(sheet.upper()) else "'" + sheet.replace("'", "''") + "'"


def parse_ref(text: str, here: str) -> tuple[str, int, int, int, int]:
    """(sheet, first row, first column, last row, last column). The rows of "A:A" are 1 and 0: down to the last used one."""
    sheet, _, cells = text.rpartition("!")
    sheet = sheet[1:-1].replace("''", "'") if sheet.startswith("'") else sheet
    first, _, last = cells.replace("$", "").partition(":")
    if a := PART.fullmatch(first):
        b = PART.fullmatch(last) if last else a
        rows, cols = sorted((int(a[4]), int(b[4]))), sorted((column_number(a[2]), column_number(b[2])))
        return sheet or here, rows[0], cols[0], rows[1], cols[1]
    cols = sorted((column_number(first), column_number(last)))
    return sheet or here, 1, cols[0], 0, cols[1]


def shift(formula: str, rows: int, cols: int) -> str:
    """The formula as Excel fills it down or across: "$" keeps its place."""
    def cell(m):
        col = m[2] if m[1] else column_letters(max(1, column_number(m[2]) + cols))
        return f"{m[1]}{col}{m[3]}{m[4] if m[3] else max(1, int(m[4]) + rows)}"

    out = []
    for kind, text in tokens(formula):
        if kind == "ref":
            sheet, bang, cells = text.rpartition("!")
            text = sheet + bang + PART.sub(cell, cells)
        out.append(text)
    return "".join(out)


# ---- parsing ----------------------------------------------------------------

def tokens(formula: str) -> list[tuple[str, str]]:
    out, at = [], 0
    while at < len(formula):
        m = TOKEN.match(formula, at)
        if not m:
            raise Unsupported(f"cannot read {formula[at:at + 12]!r}")
        out.append((m.lastgroup, m[0]))
        at = m.end()
    return out


FINE = {0, 1, 2, 4, 7, 10, 12, 24, 30, 60, 100, 365, 1000, 10000, 1000000}   # unit conversions; another number in a formula is an assumption without a name
DIGITS = {"ROUND", "ROUNDUP", "ROUNDDOWN", "TRUNC"}


def hidden(formula: str) -> list[str]:
    """The numbers written into a formula that a reader would have to guess. The digits of ROUND are not among them."""
    out, inside = [], []
    items = [t for t in tokens(formula.removeprefix("=")) if t[0] != "space"]
    for i, (kind, word) in enumerate(items):
        if word == "(":
            inside.append(items[i - 1][1].upper() if i and items[i - 1][0] == "func" else "")
        elif word == ")" and inside:
            inside.pop()
        elif kind == "number" and float(word) not in FINE and not (
                inside and inside[-1] in DIGITS and i + 1 < len(items) and items[i + 1][1] == ")" and items[i - 1][1] in (",", "-")):
            out.append(word)
    return out


class Parser:
    LEVELS = (("=", "<>", "<", ">", "<=", ">="), ("&",), ("+", "-"), ("*", "/"), ("^",))

    def __init__(self, formula: str):
        self.items = [t for t in tokens(formula.strip().removeprefix("=")) if t[0] != "space"]
        self.at = 0

    def peek(self) -> tuple[str, str]:
        return self.items[self.at] if self.at < len(self.items) else ("end", "")

    def take(self, want: str | None = None) -> tuple[str, str]:
        item = self.peek()
        if want is not None and item[1] != want or item[0] == "end":
            raise Unsupported(f"expected {want or 'a value'}, found {item[1] or 'the end'!r}")
        self.at += 1
        return item

    def parse(self):
        node = self.binary(0)
        if self.peek()[0] != "end":
            raise Unsupported(f"cannot read from {self.peek()[1]!r}")
        return node

    def binary(self, level: int):
        if level == len(self.LEVELS):
            return self.unary()
        node = self.binary(level + 1)
        while self.peek()[0] == "op" and self.peek()[1] in self.LEVELS[level]:
            op = self.take()[1]
            node = ("op", op, node, self.binary(level + 1))
        return node

    def unary(self):   # Excel: -2^2 is 4, so the sign belongs to the number
        if self.peek()[1] in ("-", "+") and self.peek()[0] == "op":
            op = self.take()[1]
            node = self.unary()
            return ("neg", node) if op == "-" else node
        node = self.atom()
        while self.peek() == ("op", "%"):
            self.take()
            node = ("percent", node)
        return node

    def atom(self):
        kind, text = self.take()
        if kind == "number":
            return ("value", float(text))
        if kind == "text":
            return ("value", text[1:-1].replace('""', '"'))
        if kind == "error":
            return ("value", Error(text))
        if kind == "ref":
            return ("ref", text)
        if kind == "name":
            return ("value", text.upper() == "TRUE") if text.upper() in ("TRUE", "FALSE") else ("name", text)
        if text == "(":
            node = self.binary(0)
            self.take(")")
            return node
        if kind == "func":
            name, args = text.upper().removeprefix("_XLFN."), []
            self.take("(")
            while self.peek()[1] != ")":
                args.append(("value", None) if self.peek()[1] == "," else self.binary(0))
                if self.peek()[1] != ")":
                    self.take(",")
                    if self.peek()[1] == ")":
                        args.append(("value", None))
            self.take(")")
            if name not in FUNCTIONS and name not in LAZY:
                raise Unsupported(f"the function {name} is not supported")
            return ("call", name, args)
        raise Unsupported(f"cannot read {text!r}")


# ---- values -----------------------------------------------------------------

class Grid(list):
    """The values of a range: a list of rows."""

    def flat(self) -> list:
        return [v for row in self for v in row]


def number(v) -> float:
    if isinstance(v, Grid):
        v = v[0][0] if len(v) == 1 and len(v[0]) == 1 else VALUE
    if isinstance(v, Error):
        raise Failed(v)
    if v is None:
        return 0.0
    if isinstance(v, (int, float)):
        return float(v)
    try:
        return float(v.replace(",", ""))
    except ValueError:
        raise Failed(VALUE) from None


def text_of(v) -> str:
    if isinstance(v, Error):
        raise Failed(v)
    if v is None:
        return ""
    if isinstance(v, bool):
        return "TRUE" if v else "FALSE"
    return f"{v:.15g}" if isinstance(v, (int, float)) else v


def truth(v) -> bool:
    if isinstance(v, str):
        if v.upper() in ("TRUE", "FALSE"):
            return v.upper() == "TRUE"
        raise Failed(VALUE)
    return bool(number(v))


def close(x: float) -> float:
    """Excel compares 15 digits, so that 0.1 + 0.2 = 0.3."""
    return float(f"{x:.15g}")


def compare(a, b) -> int:
    for v in (a, b):
        if isinstance(v, Error):
            raise Failed(v)
    if a is None:
        a = "" if isinstance(b, str) else False if isinstance(b, bool) else 0.0
    if b is None:
        b = "" if isinstance(a, str) else False if isinstance(a, bool) else 0.0

    def rank(v):
        return (2, v) if isinstance(v, bool) else (0, close(v)) if isinstance(v, (int, float)) else (1, v.casefold())
    x, y = rank(a), rank(b)
    return (x > y) - (x < y)


def numbers(args) -> list[float]:
    """What SUM and the like add up: in ranges only the numbers count."""
    out = []
    for a in args:
        if isinstance(a, Grid):
            for v in a.flat():
                if isinstance(v, Error):
                    raise Failed(v)
                if isinstance(v, (int, float)) and not isinstance(v, bool):
                    out.append(float(v))
        elif a is not None:
            out.append(number(a))
    return out


def rounding(mode):
    def run(value, digits=0.0):
        step = Decimal(1).scaleb(-int(number(digits)))
        return float((Decimal(repr(close(number(value)))) / step).quantize(Decimal(1), mode) * step)
    return run


def matcher(rule):
    """The test of SUMIF and COUNTIF: 5, "東京", ">=100", "*店"."""
    if not isinstance(rule, str):
        return lambda v: v is not None and not isinstance(v, (str, Error)) and compare(v, rule) == 0
    op, want = re.match(r"(<=|>=|<>|=|<|>)?(.*)", rule, re.S).groups()
    try:
        want = float(want)
    except ValueError:
        pass
    if isinstance(want, float):
        def same(v):
            return isinstance(v, (int, float)) and not isinstance(v, bool)
        return {
            "<": lambda v: same(v) and compare(v, want) < 0, ">": lambda v: same(v) and compare(v, want) > 0,
            "<=": lambda v: same(v) and compare(v, want) <= 0, ">=": lambda v: same(v) and compare(v, want) >= 0,
            "<>": lambda v: not same(v) or compare(v, want) != 0,
        }.get(op, lambda v: same(v) and compare(v, want) == 0)
    if op in ("<", ">", "<=", ">="):
        raise Unsupported("comparing text with < or > in a condition")
    pattern = re.compile("".join({"*": ".*", "?": "."}.get(c) or re.escape(c) for c in want), re.I | re.S)
    hit = (lambda v: v in (None, "")) if want == "" else (lambda v: isinstance(v, str) and bool(pattern.fullmatch(v)))
    return (lambda v: not hit(v)) if op == "<>" else hit


def grid(v) -> Grid:
    return v if isinstance(v, Grid) else Grid([[v]])


def picked(target, pairs) -> list:
    """The cells of `target` where every (range, condition) holds."""
    tests = [(grid(r).flat(), matcher(first(c))) for r, c in pairs]
    cells = grid(target).flat()
    if any(len(r) != len(cells) for r, _ in tests):
        raise Failed(VALUE)
    return [v for i, v in enumerate(cells) if all(t(r[i]) for r, t in tests)]


def first(v):
    if isinstance(v, Grid):
        if len(v) != 1 or len(v[0]) != 1:
            raise Failed(VALUE)
        return v[0][0]
    return v


def mean(xs: list[float]) -> float:
    if not xs:
        raise Failed(DIV0)
    return math.fsum(xs) / len(xs)


def median(xs: list[float]) -> float:
    if not xs:
        raise Failed(NUM)
    xs, n = sorted(xs), len(xs)
    return xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2


def match(value, cells, kind=1.0) -> float:
    if number(kind) != 0:
        raise Unsupported("MATCH without 0 as its last argument")
    test = matcher(first(value) if not isinstance(first(value), str) else "=" + first(value))
    for i, v in enumerate(grid(cells).flat(), 1):
        if test(v):
            return float(i)
    raise Failed(NA)


def index(cells, row, col=None):
    g, r, c = grid(cells), int(number(row)), None if col is None else int(number(col))
    if c is None:
        r, c = (1, r) if len(g) == 1 else (r, 1)
    if r < 1 or c < 1:
        raise Unsupported("INDEX of a whole row or column")
    if r > len(g) or c > len(g[0]):
        raise Failed(REF)
    return g[r - 1][c - 1]


def vlookup(value, cells, col, near=True):
    if near is None or truth(near):
        raise Unsupported("VLOOKUP without FALSE as its last argument")
    g = grid(cells)
    return index(g, match(value, Grid([[r[0]] for r in g]), 0.0), col)


def sumproduct(*args) -> float:
    grids = [grid(a) for a in args]
    if any((len(g), len(g[0])) != (len(grids[0]), len(grids[0][0])) for g in grids):
        raise Failed(VALUE)
    return math.fsum(math.prod(number(v) if isinstance(v, (float, int, Error)) and not isinstance(v, bool) else 0.0 for v in row)
                     for row in zip(*(g.flat() for g in grids)))


def date(serial) -> dt.date:
    n = int(number(serial))
    if n < 61:   # Excel counts a 29 February 1900 that never was
        raise Failed(NUM)
    return EPOCH + dt.timedelta(days=n)


def serial(day: dt.date) -> float:
    return float((day - EPOCH).days)


def make_date(y, m, d) -> float:
    months = int(number(y)) * 12 + int(number(m)) - 1
    return serial(dt.date(months // 12, months % 12 + 1, 1)) + int(number(d)) - 1


def add_months(start, months, end=False) -> float:
    day, at = date(start), None
    at = day.year * 12 + day.month - 1 + int(number(months))
    last = (dt.date((at + 1) // 12, (at + 1) % 12 + 1, 1) - dt.timedelta(days=1)).day
    return serial(dt.date(at // 12, at % 12 + 1, last if end else min(day.day, last)))


def payment(rate, count, present, future=0.0, start=0.0) -> float:
    r, n, pv, fv, at = (number(x) for x in (rate, count, present, future, start))
    if not n:
        raise Failed(NUM)
    if not r:
        return -(pv + fv) / n
    grown = (1 + r) ** n
    return -(pv * grown + fv) * r / ((grown - 1) * (1 + r * at))


def modulo(a, b) -> float:
    a, b = number(a), number(b)
    if not b:
        raise Failed(DIV0)
    return a - b * math.floor(a / b)


def root(x) -> float:
    if number(x) < 0:
        raise Failed(NUM)
    return math.sqrt(number(x))


def power(a, b) -> float:
    a, b = number(a), number(b)
    if a == 0 and b < 0:
        raise Failed(DIV0)
    out = a ** b if a or b else None
    if out is None or isinstance(out, complex):
        raise Failed(NUM)
    return out


def flags(args) -> list[bool]:
    out = []
    for a in args:
        out += [truth(v) for v in a.flat() if v is not None and not isinstance(v, str)] if isinstance(a, Grid) else [truth(a)]
    if not out:
        raise Failed(VALUE)
    return out


pairs = lambda args: list(zip(args[::2], args[1::2]))   # noqa: E731
FUNCTIONS = {
    "SUM": lambda *a: math.fsum(numbers(a)), "AVERAGE": lambda *a: mean(numbers(a)), "MEDIAN": lambda *a: median(numbers(a)),
    "MIN": lambda *a: min(numbers(a), default=0.0), "MAX": lambda *a: max(numbers(a), default=0.0),
    "COUNT": lambda *a: float(sum(isinstance(v, (int, float)) and not isinstance(v, bool) for x in a for v in grid(x).flat())),
    "COUNTA": lambda *a: float(sum(v is not None for x in a for v in grid(x).flat())),
    "ROUND": rounding(ROUND_HALF_UP), "ROUNDUP": rounding(ROUND_UP), "ROUNDDOWN": rounding(ROUND_DOWN), "TRUNC": rounding(ROUND_DOWN),
    "INT": lambda x: float(math.floor(close(number(x)))), "ABS": lambda x: abs(number(x)), "MOD": modulo, "SQRT": root, "POWER": power,
    "CEILING": lambda x, s: float((Decimal(repr(close(number(x)))) / Decimal(repr(number(s)))).quantize(Decimal(1), ROUND_CEILING) * Decimal(repr(number(s)))) if number(s) else 0.0,
    "FLOOR": lambda x, s: float((Decimal(repr(close(number(x)))) / Decimal(repr(number(s)))).quantize(Decimal(1), ROUND_FLOOR) * Decimal(repr(number(s)))) if number(s) else _fail(DIV0),
    "AND": lambda *a: all(flags(a)), "OR": lambda *a: any(flags(a)), "NOT": lambda x: not truth(x),
    "SUMIF": lambda r, c, t=None: math.fsum(numbers([Grid([picked(r if t is None else t, [(r, c)])])])),
    "COUNTIF": lambda r, c: float(len(picked(r, [(r, c)]))),
    "AVERAGEIF": lambda r, c, t=None: mean(numbers([Grid([picked(r if t is None else t, [(r, c)])])])),
    "SUMIFS": lambda t, *a: math.fsum(numbers([Grid([picked(t, pairs(a))])])),
    "COUNTIFS": lambda *a: float(len(picked(a[0], pairs(a)))),
    "SUMPRODUCT": sumproduct, "VLOOKUP": vlookup, "INDEX": index, "MATCH": match, "PMT": payment,
    "DATE": make_date, "YEAR": lambda d: float(date(d).year), "MONTH": lambda d: float(date(d).month), "DAY": lambda d: float(date(d).day),
    "EDATE": add_months, "EOMONTH": lambda d, m: add_months(d, m, True),
    "CONCATENATE": lambda *a: "".join(text_of(first(x)) for x in a), "LEN": lambda x: float(len(text_of(first(x)))),
}
LAZY = {"IF", "IFERROR"}   # only the branch that is needed is worked out


def _fail(error: Error):
    raise Failed(error)


# ---- a workbook -------------------------------------------------------------

class Book:
    """cells: {sheet: {(row, column): a value, or a formula that starts with "="}}; names: {name: "Sheet!$B$3"}."""

    def __init__(self, cells: dict[str, dict], names: dict[str, str] | None = None):
        self.cells = cells
        self.names = {k.casefold(): v for k, v in (names or {}).items()}
        self.last = {s: max((r for r, _ in c), default=0) for s, c in cells.items()}
        self.done: dict[tuple, object] = {}
        self.open: list[tuple] = []

    def value(self, sheet: str, row: int, col: int):
        key = (sheet, row, col)
        if key in self.done:
            return self.done[key]
        raw = self.cells[sheet].get((row, col))
        if not (isinstance(raw, str) and raw.startswith("=")):
            return raw
        if key in self.open:
            raise Circular(" → ".join(f"{s}!{address(r, c)}" for s, r, c in [*self.open[self.open.index(key):], key]))
        self.open.append(key)
        try:
            out = first(self.run(Parser(raw).parse(), sheet))
            out = 0.0 if out is None else out   # "=A1" of an empty cell shows 0
            if isinstance(out, float) and not math.isfinite(out):
                out = NUM
        except Failed as ex:
            out = ex.error
        except (OverflowError, ValueError, TypeError) as ex:
            if isinstance(ex, (Unsupported, Circular)):
                raise
            out = NUM if isinstance(ex, OverflowError) else VALUE
        finally:
            self.open.pop()
        self.done[key] = out
        return out

    def results(self) -> tuple[dict, dict]:
        """({(sheet, row, column): result of a formula}, {the same: why there is none})"""
        out, lost, limit = {}, {}, sys.getrecursionlimit()
        sys.setrecursionlimit(max(limit, 20_000))
        try:
            for sheet, cells in self.cells.items():
                for (row, col), raw in sorted(cells.items()):
                    if isinstance(raw, str) and raw.startswith("="):
                        try:
                            out[sheet, row, col] = self.value(sheet, row, col)
                        except (Unsupported, Circular, RecursionError) as ex:
                            self.open.clear()
                            lost[sheet, row, col] = str(ex)
        finally:
            sys.setrecursionlimit(limit)
        return out, lost

    def range(self, text: str, here: str):
        sheet, r1, c1, r2, c2 = parse_ref(text, here)
        if sheet not in self.cells:
            raise Failed(REF)
        if ":" not in text:
            return self.value(sheet, r1, c1)
        r2 = r2 or max(1, self.last[sheet])
        if (r2 - r1 + 1) * (c2 - c1 + 1) > 1_000_000:
            raise Unsupported("a range this large")
        return Grid([[self.value(sheet, r, c) for c in range(c1, c2 + 1)] for r in range(r1, r2 + 1)])

    def run(self, node, here: str):
        kind = node[0]
        if kind == "value":
            return node[1]
        if kind == "ref":
            return self.range(node[1], here)
        if kind == "name":
            target = self.names.get(node[1].casefold())
            if target is None:
                raise Failed(NAME)
            return self.run(Parser(target).parse(), here)
        if kind == "neg":
            return -number(self.run(node[1], here))
        if kind == "percent":
            return number(self.run(node[1], here)) / 100
        if kind == "op":
            return self.operate(node[1], first(self.run(node[2], here)), first(self.run(node[3], here)))
        name, args = node[1], node[2]
        if name == "IF":
            if not 2 <= len(args) <= 3:
                raise Unsupported("IF needs a condition and two results")
            branch = args[1] if truth(first(self.run(args[0], here))) else args[2] if len(args) > 2 else ("value", False)
            return self.run(branch, here)
        if name == "IFERROR":
            try:
                got = first(self.run(args[0], here))
                if not isinstance(got, Error):
                    return got
            except Failed:
                pass
            return self.run(args[1], here)
        try:
            return FUNCTIONS[name](*(self.run(a, here) for a in args))
        except TypeError as ex:
            raise Unsupported(f"{name} does not take these arguments") from ex

    @staticmethod
    def operate(op: str, a, b):
        if op == "&":
            return text_of(a) + text_of(b)
        if op in ("=", "<>", "<", ">", "<=", ">="):
            c = compare(a, b)
            return {"=": c == 0, "<>": c != 0, "<": c < 0, ">": c > 0, "<=": c <= 0, ">=": c >= 0}[op]
        x, y = number(a), number(b)
        if op == "/":
            if not y:
                raise Failed(DIV0)
            return x / y
        if op == "^":
            return power(x, y)
        out = x + y if op == "+" else x - y if op == "-" else x * y
        return 0.0 if op in "+-" and out and abs(out) < 1e-15 * max(abs(x), abs(y)) else out   # Excel: 0.3-0.1-0.2 ends at 0
