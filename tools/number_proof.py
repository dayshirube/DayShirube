"""Compare the numbers of a deck or a document with the material they came from.

Shared by documents (doc_proof.py) and the Slides pack (packs/slide-deck/skills/slide-deck/proof.py). An entry says where a
number comes from, and the material itself is read to see whether that is true:
  {"text": "1,240件", "from": "/abs/memo.md", "quote": "11月の問い合わせは1,240件"}   # words of the material
  {"text": "1.6倍", "calc": "1240 / 780"}                    # computed; its inputs need entries of their own
  {"text": "30分", "note": "試行の目標。部長会で決める"}        # an assumption or a goal: no material to compare
  {"text": "60万円", "from": "費用.xlsx", "cell": "費用[合計,金額]"}   # a cell the number follows (doc_link.py)
`from` is a file, a task id (PROJ-123) or a web page. Only words and numbers are compared, never what they mean.
"""
from __future__ import annotations

import ast
import re
import unicodedata
from decimal import ROUND_HALF_UP, Decimal, DivisionByZero, InvalidOperation
from pathlib import Path

TEXT = {".md", ".markdown", ".txt", ".csv", ".tsv", ".json", ".yaml", ".yml", ".html", ".htm", ".log"}
DOCS = {".pdf", ".docx", ".docm", ".pptx", ".pptm", ".xlsx", ".xlsm"}
MAX_TEXT = 3_000_000
MAX_FILES = 40                     # files read from one folder
TASK_RE = re.compile(r"^[A-Z][A-Z0-9]*-\d+$")
WEB_RE = re.compile(r"^https?://", re.I)
# States a person should look at. The others (ok, calc, assumed, web) are fine as they are.
BAD = {"missing", "denied", "unreadable", "quote", "number", "gone", "formula", "input", "empty", "moved", "cell", "rows"}

SCALE = {"兆": Decimal(10) ** 12, "億": Decimal(10) ** 8, "万": Decimal(10) ** 4, "千": Decimal(1000)}
UNITS = ("ポイント|パーセント|%|pt|円|ドル|件|人|名|社|店舗|台|冊|倍|割|時間|分|秒|か月|ヶ月|カ月|ヵ月|回|km|kg|GB|MB|TB")
# A unit follows at once or after one space: a tab leads to the next cell
AMOUNT = re.compile(rf"(?<![A-Za-z0-9_.,])(?P<n>\d[\d,]*(?:\.\d+)?)[ ]?(?P<s>[兆億万千]?)(?P<more>(?:\d[\d,]*(?:\.\d+)?[億万千])*)[ ]?(?P<u>{UNITS})?", re.I)
SAME_UNIT = {"名": "人", "ヶ月": "か月", "カ月": "か月", "ヵ月": "か月", "パーセント": "%", "ポイント": "pt"}
ROUGH = re.compile(r"約|およそ|ほぼ|強|弱|超|前後|程度|以上")


def plain(text) -> str:
    return unicodedata.normalize("NFKC", str(text if text is not None else ""))


def squeeze(text) -> str:
    """Without spaces and Markdown marks, so a quote is found across line breaks and emphasis."""
    return re.sub(r"[\s*_`|>#\\]+", "", plain(text))


def amounts(text) -> list[dict]:
    """Numbers in a text: {"value": 600000, "unit": "円", "text": "60万円", "digits": smallest shown step}"""
    out = []
    for m in AMOUNT.finditer(plain(text)):
        scale = SCALE.get(m["s"], Decimal(1))
        value = Decimal(m["n"].replace(",", "")) * scale
        for part in re.finditer(r"(\d[\d,]*(?:\.\d+)?)([億万千])", m["more"] or ""):
            scale = SCALE[part[2]]
            value += Decimal(part[1].replace(",", "")) * scale
        places = len(m["n"].partition(".")[2]) if not m["more"] else 0
        unit = (m["u"] or "").strip()
        unit = SAME_UNIT.get(unit, unit)
        if unit == "割":
            value, unit, scale = value * 10, "%", scale * 10
        out.append({"value": value, "unit": unit, "text": m[0].strip(), "step": scale / (Decimal(10) ** places)})
    return out


DATE = re.compile(r"\d{4}年度?(?:\d{1,2}月(?:\d{1,2}日)?)?|\d{1,2}月(?:\d{1,2}日)?|\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?|\d{1,2}/\d{1,2}|\d{1,2}:\d{2}")


def cell_amounts(text) -> list[dict]:
    """The numbers of a table cell: "180万円", "1,240". A date is not a number, and a sentence only counts with units."""
    text = DATE.sub(" ", plain(text))
    return amounts(text) if re.match(r"^[\s+\-−▲△約¥$]*\d", text) else claims(text)


def claims(text) -> list[dict]:
    """Numbers a reader may ask about: with a unit, and not "1件あたり" and the like."""
    return [a for a in amounts(text) if a["unit"] and not (a["value"] == 1 and a["unit"] in {"件", "人", "社", "回", "台", "冊"})]


def agrees(shown: dict, found: dict, rough: bool = False) -> bool:
    """The number on the slide against one of the material. Units must match when both have one."""
    a, b = shown["value"], found["value"]
    if shown["unit"] and found["unit"] and shown["unit"] != found["unit"]:
        return False
    options = [b] + ([b * 100] if shown["unit"] == "%" and not found["unit"] else [])   # 0.62 in a spreadsheet cell
    if any(a == x for x in options):
        return True
    return rough and any(a == rounded(x, shown["step"]) for x in options)


def rounded(value: Decimal, step: Decimal) -> Decimal:
    return (value / step).quantize(Decimal(1), ROUND_HALF_UP) * step


# ---- material ---------------------------------------------------------------

class Material:
    """One readable source: its lines, and the text without spaces with the line each character came from."""

    def __init__(self, text: str):
        self.lines = text.splitlines()
        parts, self.starts, at = [], [], 0
        for line in self.lines:
            self.starts.append(at)
            parts.append(squeeze(line))
            at += len(parts[-1])
        self.joined = "".join(parts)
        self._amounts = None

    def find(self, quote) -> int:
        """1-based line of the quote, or 0. "40件" is not found inside "140件"."""
        q = squeeze(quote)
        if not q:
            return 0
        head = r"(?<![\d.,])" if q[0].isdigit() else ""
        tail = r"(?![\d]|[.,]\d)" if q[-1].isdigit() else ""
        m = re.search(head + re.escape(q) + tail, self.joined)
        return self.line_at(m.start()) if m else 0

    def line_at(self, offset: int) -> int:
        lo, hi = 0, len(self.starts)
        while lo < hi:
            mid = (lo + hi) // 2
            lo, hi = (mid + 1, hi) if self.starts[mid] <= offset else (lo, mid)
        return lo

    def place(self, line: int) -> str:
        """The page or the heading above a line, to tell a person where to look."""
        for text in reversed(self.lines[:line]):
            if m := re.match(r"^--- (\d+) ページ ---$", text):
                return f"{m[1]}ページ"
            if m := re.match(r"^#{1,6}\s+(.+?)\s*#*$", text):
                return plain(m[1]).strip("* ")[:60]
        return ""

    @property
    def numbers(self) -> list[dict]:
        if self._amounts is None:
            self._amounts = [{**a, "line": i} for i, line in enumerate(self.lines, 1) for a in amounts(line)]
        return self._amounts


class Problem(Exception):
    def __init__(self, state: str, detail: str = ""):
        super().__init__(detail)
        self.state = state


_CACHE: dict[tuple, Material] = {}


def _secret(path: Path) -> bool:
    try:
        from codenotes import is_secret
    except ImportError:
        return path.name.startswith(".env") or ".private." in path.name
    return is_secret(path)


def read_file(path: Path) -> Material:
    if _secret(path):
        raise Problem("denied")
    if not path.is_file():
        raise Problem("missing")
    stat, ext = path.stat(), path.suffix.lower()
    key = (str(path), stat.st_mtime_ns, stat.st_size)
    if key in _CACHE:
        return _CACHE[key]
    if ext in DOCS:
        from doc_text import extract
        try:
            text = extract(path)
        except Exception as ex:   # noqa: BLE001  damaged, locked, scanned, or no tool for PDF here
            raise Problem("unreadable", str(ex)) from None
    elif ext in TEXT:
        if stat.st_size > MAX_TEXT:
            raise Problem("unreadable", "too large")
        text = path.read_text(encoding="utf-8-sig", errors="replace")
        if ext in {".html", ".htm"}:
            import html
            text = html.unescape(re.sub(r"<[^>]+>", " ", re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", text)))
    else:
        raise Problem("unreadable", f"{ext or 'this kind of file'} has no text")
    if len(_CACHE) >= 64:
        _CACHE.pop(next(iter(_CACHE)))
    material = _CACHE[key] = Material(text)
    return material


def read_task(task_id: str, ws: Path) -> Material:
    """A task as text: title, next action, notes and its log."""
    import yaml
    for f in sorted((ws / "data" / "projects").glob("*.yaml")):
        raw = f.read_text(encoding="utf-8")
        if task_id not in raw or ".private." in f.name:
            continue
        for task in (yaml.safe_load(raw) or {}).get("tasks") or []:
            if task.get("id") != task_id:
                continue
            out = [f"# {task.get('title', '')}"]
            for field in ("description", "goal", "next_action", "waiting_for", "resume_note"):
                if task.get(field):
                    out += str(task[field]).splitlines()
            out += [f"{x.get('date', '')} {x.get('note', '')}" for x in task.get("log") or [] if isinstance(x, dict)]
            return Material("\n".join(out))
    raise Problem("missing")


class Library:
    """Reads each source once. `allowed(path)` raises PermissionError for files the caller may not show.
    A relative path starts at `base` (the folder of a document), then at the workspace."""

    def __init__(self, ws: Path, allowed=None, base: Path | None = None):
        self.ws, self.allowed, self.seen, self.books = Path(ws), allowed, {}, {}
        self.base = Path(base) if base else self.ws

    def path(self, raw: str) -> Path:
        p = Path(raw).expanduser()
        if p.is_absolute():
            return p
        near = self.base / p
        return near if near.exists() or not (self.ws / p).exists() else self.ws / p

    def get(self, raw: str) -> Material:
        if raw not in self.seen:
            try:
                self.seen[raw] = self._read(raw)
            except Problem as ex:
                self.seen[raw] = ex
            except OSError:
                self.seen[raw] = Problem("missing")
        found = self.seen[raw]
        if isinstance(found, Problem):
            raise found
        return found

    def _open(self, raw: str) -> Path:
        path = self.path(raw)
        if self.allowed and path.exists():
            try:
                self.allowed(str(path))
            except (PermissionError, FileNotFoundError):
                raise Problem("denied") from None
        return path

    def _read(self, raw: str) -> Material:
        return read_task(raw, self.ws) if TASK_RE.fullmatch(raw) else read_file(self._open(raw))

    def workbook(self, raw: str):
        """An Excel file with its cells, for entries that name one."""
        import sheet_read
        if raw not in self.books:
            path = self._open(raw)
            if _secret(path):
                raise Problem("denied")
            if not path.is_file():
                raise Problem("missing")
            if path.suffix.lower() not in (".xlsx", ".xlsm"):
                raise Problem("unreadable", "cell and cells need an Excel file")
            try:
                self.books[raw] = sheet_read.complete(sheet_read.load(path))
            except RuntimeError as ex:
                raise Problem("unreadable", str(ex)) from None
        return self.books[raw]


# ---- checks -----------------------------------------------------------------

def calculate(formula: str) -> tuple[Decimal, list[Decimal]]:
    """The value of "1240 / 780" and the numbers used in it. Only + - * / and brackets."""
    text = plain(formula).replace("×", "*").replace("÷", "/").replace("−", "-").replace(",", "").strip()
    if not text or len(text) > 200:
        raise ValueError("formula")
    used = []

    def run(node):
        if isinstance(node, ast.Expression):
            return run(node.body)
        if isinstance(node, ast.Constant) and type(node.value) in (int, float):
            used.append(Decimal(ast.get_source_segment(text, node)))
            return used[-1]
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
            return -run(node.operand) if isinstance(node.op, ast.USub) else run(node.operand)
        if isinstance(node, ast.BinOp):
            a, b = run(node.left), run(node.right)
            if isinstance(node.op, ast.Add):
                return a + b
            if isinstance(node.op, ast.Sub):
                return a - b
            if isinstance(node.op, ast.Mult):
                return a * b
            if isinstance(node.op, ast.Div):
                return a / b
        raise ValueError("formula")

    try:
        return run(ast.parse(text, mode="eval")), used
    except (SyntaxError, InvalidOperation, DivisionByZero, RecursionError):
        raise ValueError("formula") from None


# ---- entries ----------------------------------------------------------------

def number_of(value) -> dict:
    """A number drawn from data, without a unit."""
    value = Decimal(str(value))
    return {"value": abs(value), "unit": "", "text": format(value, "f"), "step": Decimal(1)}


def check_entry(ref: dict, shown: list[dict], library: Library, known: list[Decimal]) -> dict:
    """{"state", "line", "place", "detail", "seen"} for one entry. `shown` holds the numbers it speaks for; without `text` it
    speaks for a whole chart or table, whose numbers may stand anywhere in the material."""
    if ref.get("calc"):
        try:
            value, used = calculate(ref["calc"])
        except ValueError:
            return {"state": "formula"}
        options = [abs(value)] + ([abs(value) * 100] if any(a["unit"] == "%" for a in shown) else [])
        if not shown or not any(a["value"] == rounded(x, a["step"]) for a in shown for x in options):
            return {"state": "formula", "detail": f"{value:.4f}".rstrip("0").rstrip(".")}
        plain_numbers = {Decimal(x) for x in (1, 2, 12, 24, 60, 100, 1000)}   # unit conversions and averages
        loose = [n for n in used if n not in plain_numbers and n not in known]
        return {"state": "input", "detail": "、".join(format(n, "f") for n in loose)} if loose else {"state": "calc"}
    source = str(ref.get("from") or "").strip()
    if ref.get("cell") and ref.get("text"):
        import doc_link
        try:
            return doc_link.entry(ref, library)
        except Problem as ex:
            return {"state": ex.state, "detail": str(ex)}
    if not source:
        return {"state": "assumed"} if str(ref.get("note") or "").strip() else {"state": "empty"}
    if WEB_RE.match(source):
        return {"state": "web"}
    try:
        material = library.get(source)
    except Problem as ex:
        return {"state": ex.state, "detail": str(ex)}
    quote, line = ref.get("quote"), 0
    if quote:
        line = material.find(quote)
        if not line:
            return {"state": "quote"}
        pool = [{**a, "line": line} for a in amounts(quote)]
    elif not ref.get("text"):
        pool = material.numbers
    else:
        return {"state": "empty"}   # a sentence needs the words it came from
    seen = lambda: {} if quote or not line else {"seen": material.lines[line - 1].strip()[:200]}   # noqa: E731
    rough, lost = bool(ROUGH.search(str(ref.get("text") or ""))), []
    for a in shown:
        hit = next((f for f in pool if agrees(a, f, rough)), None)
        if not hit:
            lost.append(a["text"])
        elif not line:
            line = hit["line"]
    if lost:
        return {"state": "number", "line": line, "place": material.place(line), "detail": "、".join(dict.fromkeys(lost)), **seen()}
    return {"state": "ok", "line": line, "place": material.place(line), **seen()}


def resolve(entries: list[tuple[dict, list[dict] | None]], library: Library, given: dict[int, dict] | None = None) -> list[dict]:
    """Results in the order of `entries`: (ref, the numbers it speaks for, or None when they are no longer there).
    `given` holds results that are known already, by position."""
    results: list[dict | None] = [None] * len(entries)
    known: list[Decimal] = []

    def run(formulas: bool):
        for i, (ref, shown) in enumerate(entries):
            if bool(ref.get("calc")) != formulas or results[i] and results[i]["state"] != "input":
                continue
            got = results[i] = {"state": "gone"} if shown is None else (given or {}).get(i) or check_entry(ref, shown, library, known)
            if shown is None and ref.get("quote") and check_entry(ref, [], library, known)["state"] == "ok":
                known.extend(a["value"] for a in amounts(ref["quote"]))   # the material still says it: a formula with it is not wrong
            if got["state"] in {"ok", "calc", "web", "assumed"}:
                stated = [a for t in (ref.get("text"), ref.get("quote")) if t for a in amounts(t)]
                known.extend(a["value"] for a in [*stated, *shown])
                known.extend(a["value"] / k for a in stated for k in SCALE.values() if a["value"] >= k)   # "60万円" used as 60

    run(False)
    for _ in range(3):   # a formula may use the result of another one
        run(True)
    return results


def rows_of(refs: list[dict], results: list[dict], library: Library, keys: tuple[str, ...]) -> list[dict]:
    """What the screen shows for each entry."""
    rows = [{**{k: r[k] for k in keys if r.get(k)}, **got} for r, got in zip(refs, results)]
    for r in rows:
        if r.get("from") and not TASK_RE.fullmatch(str(r["from"])) and not WEB_RE.match(str(r["from"])):
            r["path"] = str(library.path(str(r["from"])))   # what the screen opens
    return rows


def quoted(rows: list[dict]) -> list[dict]:
    """The numbers of confirmed quotes: "6名から7名に" also covers 6名."""
    return [a for r in rows if r["state"] == "ok" and r.get("quote") for a in amounts(r["quote"])]


# ---- command line -----------------------------------------------------------

SAY = {
    "missing": "the material is gone or moved", "denied": "this material may not be read here", "unreadable": "no text could be read from the material",
    "quote": "the quote is not in the material; copy its words exactly", "number": "the material does not say this number",
    "gone": "the text no longer shows this; fix the text or remove the ref", "formula": "the formula gives another number",
    "moved": "Excel has another number now; run `doc sync`", "cell": "the place in the Excel file is not found", "rows": "the table and the Excel table have different rows",
    "input": "numbers in the formula have no ref", "empty": "needs from + quote, calc, or a note",
}


def complaint(r: dict) -> str:
    detail = "".join(f" ({r[k]})" for k in ("detail", "hint") if r.get(k))
    return f"「{r.get('text') or r.get('at') or r.get('table') or '?'}」 {SAY[r['state']]}{detail}"


def tally(result: dict) -> str:
    return f"Numbers: {result['total'] - result['bad']} of {result['total']} origins confirmed, {result['bad']} to look at, {result['open']} without an origin"


def expand(raw: str, library: Library) -> list[str]:
    """A folder stands for the documents in it (newest first)."""
    if TASK_RE.fullmatch(raw) or WEB_RE.match(raw):
        return [raw]
    root = library.path(raw)
    if not root.is_dir():
        return [raw]
    files = [p for p in root.rglob("*") if p.suffix.lower() in (TEXT | DOCS) - {".json", ".log", ".html", ".htm"} and p.is_file() and not _secret(p)
             and not any(part.startswith(".") or part in {"node_modules", "archive"} for part in p.relative_to(root).parts)]
    return [str(p) for p in sorted(files, key=lambda p: -p.stat().st_mtime)[:MAX_FILES]]


def material_report(sources: list, library: Library, words: list[str], limit: int = 14_000) -> str:
    """The materials with their numbered lines: short ones in full, else the lines with numbers, or those with any of the words."""
    out = []
    sources = [x for raw in sources for x in expand(str(raw), library)]
    share = max(900, limit // len(sources))
    wanted = [squeeze(w).lower() for w in words if squeeze(w)]
    for raw in sources:
        if WEB_RE.match(raw):
            out.append(f"== {raw}\n  (web page: open it yourself and quote its words)")
            continue
        try:
            material = library.get(raw)
        except Problem as ex:
            free = ex.state == "missing" and "/" not in raw and "\\" not in raw and not TASK_RE.fullmatch(raw)
            out.append(f"== {raw}\n  " + ("(a note from the person, not a file)" if free else f"✗ {SAY.get(ex.state, ex.state)} {ex}".rstrip()))
            continue
        picked, size, more = [], 0, 0
        whole = not wanted and sum(len(x.strip()[:220]) + 8 for x in material.lines if x.strip()) <= share   # a short one is read in full
        for i, line in enumerate(material.lines, 1):
            text = line.strip()
            if not text or not (any(w in squeeze(text).lower() for w in wanted) if wanted else whole or text.startswith("#") or amounts(text)):
                continue
            row = f"  L{i}: {text[:220]}"
            if size + len(row) > share:
                more += 1
                continue
            picked.append(row)
            size += len(row)
        note = f"  … {more} more lines; narrow it down with words" if more else ""
        out.append("\n".join(filter(None, [f"== {raw} ({len(material.lines)} lines)", *picked, note])))
    return "\n".join(out)
