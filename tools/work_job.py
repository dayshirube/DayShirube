"""One piece of work handed to DayShirube Cloud: this PC reads the documents, applies the edits to copies, and shows the result.

The gateway decides what to look for, what to write, and whether the result is right. This side decides what may be read and
changed: originals are never written, and a result whose sources changed meanwhile is not shown as finished.
Used by `tasks.py work-job` (parts/55_work_job.py) and, from the screen, by work_job_desk.py. How it works: docs/commands/work-job.md.
"""
from __future__ import annotations

import difflib
import fnmatch
import hashlib
import json
import os
import re
import secrets
import threading
import time
import uuid
from datetime import datetime
from pathlib import Path

PLACES = {"data/daily": "日ごとの計画と記録", "data/docs": "資料", "data/memos": "会議・電話・チャットなどの控え", "minutes": "議事録",
          "data/projects": "タスクと、その日付つきの作業の記録 log（大枠ごとの YAML）。済んだこと・公開したこと・今の状態は、まずここで確かめる", "data/decisions.yaml": "決めたことの一覧", "data/people.yaml": "関わる人",
          "data/recurring.yaml": "固定の会議"}
TEXT = {".md", ".markdown", ".txt", ".yaml", ".yml", ".csv"}
EDITABLE = {".md", ".markdown", ".txt"}
MAX_GOAL = 2000
MAX_ROWS, MAX_LINES, MAX_READ, MAX_ANSWER, MAX_BYTES = 300, 25, 400, 5000, 2_000_000   # what the search is shown is most of its cost
MAX_LOOKS = 30       # the gateway stops a search earlier; this ends the loop if it ever does not
REPAIRS = 1
LONG = 3000          # characters. A longer document that is only consulted is handed over in part: the lines the search
                     # names ("path:120-135"), or else every line it was shown
WRAP_UP_MICROUSD = 5000   # the gateway ends a search at about twice this. Without a warning it was cut off empty-handed
WRAP_UP = "\n\n（探すのに使える量の半分を使いました。足りない点だけを確かめ、次の1〜2回のうちに hand_over で渡してください）"
MAX_HAND = 60000     # characters of all documents together; the gateway takes no more
WHOLE_ITEM = 25      # lines. A YAML entry up to this size is kept whole around a line that was shown
DAY = re.compile(r"20\d\d-\d\d-\d\d")
MASK = "[REDACTED]"
OUTCOMES = ("done", "nothing", "handback", "changed", "failed")
GATE = threading.RLock()   # job.json is read by the screen while a job writes it


class Stopped(Exception):
    """The person stopped this job. An answer that arrives later is thrown away."""


class Refused(Exception):
    """These edits cannot be applied. The reason goes back to the gateway once."""


def _hide(text: str) -> str:
    from secrets_vault import redact
    return redact(text)


def _indent(line: str) -> int:
    return len(line) - len(line.lstrip(" "))


def _around(lines: list[str], i: int, is_yaml: bool) -> set[int]:
    """The lines that say what line i belongs to: the YAML entry and its parents (a task's id, title, status), or the heading above it."""
    keep = {i}
    if not is_yaml:
        head = next((k for k in range(i, -1, -1) if lines[k].startswith("#")), None)
        return keep if head is None else keep | {head}
    depth, k = _indent(lines[i]), i
    while True:
        if lines[k].lstrip().startswith("- "):
            end = next((n for n in range(k + 1, len(lines)) if lines[n].strip() and _indent(lines[n]) <= depth), len(lines))
            keep.update(range(k, end if end - k <= WHOLE_ITEM else k + 3))
        k = next((n for n in range(k - 1, -1, -1) if lines[n].strip() and _indent(lines[n]) < depth), None)
        if k is None:
            return keep
        depth = _indent(lines[k])
        keep.add(k)


def _line_mark(line: str) -> str:
    return hashlib.sha256(line.encode()).hexdigest()[:12]


class Desk:
    """What the AI may see and touch: text under PLACES, and copies of it. It has no way to write an original."""

    def __init__(self, ws: Path):
        from bridge_ai_agent import Box
        self.ws = ws.resolve()
        self.box = Box(self.ws)
        self.places = [p for p in PLACES if (self.ws / p).exists()]
        self.docs: dict[str, str] = {}      # the full text of what was handed over
        self.seen: dict[str, str] = {}      # path -> what _same() compares: the digest of the file, or the lines that were used
        self.shown: dict[str, set[int]] = {}   # path -> lines the search was shown

    def folders(self) -> str:
        rows = [f"{p}{'/' if (self.ws / p).is_dir() else ''}（{PLACES[p]}）" for p in self.places]
        return "\n".join(rows) + (f"\n\n{LONG}文字を超える資料（タスクの YAML など）を参考として渡すときは、hand_over の files に「パス:開始行-終了行」の形で、"
                                  "仕事に要る行だけを書く（例: data/projects/a.yaml:120-135）。離れた行は1つずつ分けて並べる。渡すのは合わせて5000文字くらいまで。全体を読まず、grep で見つけた行の前後だけを読む。")

    # ---- reading ----
    def _open(self, f: Path) -> bool:
        """Inside PLACES after links are followed, and not one of the files no AI may read."""
        real = f.resolve()
        return (any(real == self.ws / p or (self.ws / p) in real.parents for p in self.places)
                and not self.box._private(real) and not any(x.startswith(".") for x in real.relative_to(self.ws).parts))

    def _file(self, path: str) -> Path:
        f = self.ws / str(path or "").strip().lstrip("/")
        if not self._open(f) or not f.is_file():
            raise FileNotFoundError(path)
        return f

    def _name(self, f: Path) -> str:
        return Path(os.path.normpath(f)).relative_to(self.ws).as_posix()

    def _files(self, path: str) -> list[Path]:
        path = str(path or "").strip().strip("/").removeprefix("./")
        roots = [self.ws / path] if path not in ("", ".", "data") else [self.ws / p for p in self.places if not path or path == "." or p.startswith("data/")]
        found = []
        for root in roots:
            if self._open(root):
                found += [root] if root.is_file() else [f for f in root.rglob("*") if f.is_file() and self._open(f)]
        return sorted(set(found))

    def _text(self, f: Path) -> str:
        import doc_text
        if f.stat().st_size > (doc_text.MAX_BYTES if doc_text.supported(f) else MAX_BYTES):
            raise ValueError("大きすぎて読めません")
        if doc_text.supported(f):
            try:
                return doc_text.extract(f)
            except RuntimeError as ex:
                raise ValueError(str(ex)) from None
        if f.suffix.lower() not in TEXT:
            raise ValueError("文字の資料ではありません")
        with f.open(encoding="utf-8", newline="") as stream:   # keep CRLF, so that a copy differs only where it was edited
            return stream.read()

    def list(self, path: str = "", pattern: str = "") -> str:
        names = [self._name(f) for f in self._files(path)]
        path = str(path or "").strip().strip("/").removeprefix("./")
        path = "" if path == "." else path
        if pattern:
            hits = [n for n in names if any(fnmatch.fnmatch(n, x) for x in (pattern, f"{path}/{pattern}")) or fnmatch.fnmatch(n.rsplit("/", 1)[-1], pattern)]
        elif not path:
            return self.folders()
        else:   # one level, as a folder listing is
            cut = len(path) + 1
            hits = list(dict.fromkeys(n[:cut] + n[cut:].split("/")[0] + "/" if "/" in n[cut:] else n for n in names))
        more = f"\n（ほかに {len(hits) - MAX_ROWS} 件）" if len(hits) > MAX_ROWS else ""
        return ("\n".join(hits[:MAX_ROWS]) or "ありません") + more

    def grep(self, pattern: str, path: str = "", glob: str = "") -> str:
        try:
            seek = re.compile(pattern)
        except re.error as ex:
            return f"正規表現の誤り: {ex}"
        hits = []
        for f in self._files(path):
            name = self._name(f)
            if f.suffix.lower() not in TEXT or (glob and not (fnmatch.fnmatch(name, glob) or fnmatch.fnmatch(f.name, glob))):
                continue
            try:
                lines = self._text(f).splitlines()
            except (OSError, ValueError):
                continue
            for i, line in enumerate(lines, 1):
                m = seek.search(line[:2000])
                if m:   # show the match itself: an entry of a task's log is one long line
                    cut = max(0, m.start() - 80) if m.end() > 200 else 0
                    day = DAY.search(line[:80]) or DAY.search(name)
                    hits.append((day[0] if day else "", f"{name}:{i}:{'…' if cut else ''}{line[cut:cut + 200]}"))
        more = len(hits) - MAX_LINES
        if more > 0:   # the latest say how things stand now; a file has them last
            latest = sorted(range(len(hits)), key=lambda k: (hits[k][0], k))[-MAX_LINES:]
            hits = [hits[k] for k in sorted(latest)]
        return ("\n".join(x for _, x in hits) or "ありません") + (f"\n（日付の新しい {MAX_LINES} 行。ほかに {more} 行。言葉か場所を絞ってください）" if more > 0 else "")

    def read(self, path: str, offset: int = 1, limit: int = MAX_READ) -> str:
        lines = self._text(self._file(path)).splitlines()
        start = max(1, int(offset or 1))
        part = lines[start - 1:start - 1 + min(max(1, int(limit or MAX_READ)), MAX_READ)]
        rest = len(lines) - (start - 1 + len(part))
        return "\n".join(f"{i}\t{x[:2000]}" for i, x in enumerate(part, start)) + (f"\n（あと {rest} 行）" if rest > 0 else "")

    def call(self, name: str, arguments: str) -> str:
        """Answer one request of the search. A mistake in it becomes the answer, never an exception."""
        try:
            args = json.loads(arguments or "{}")
            if name not in ("list", "grep", "read") or not isinstance(args, dict):
                return "その道具はありません"
            out = getattr(self, name)(**args)
        except FileNotFoundError:
            return "ありません（または読めない場所です）"
        except (OSError, TypeError, ValueError) as ex:
            return f"読めません: {type(ex).__name__ if isinstance(ex, (OSError, TypeError)) else ex}"
        out = _hide(out)
        if len(out) > MAX_ANSWER:
            out = out[:MAX_ANSWER] + "\n（長いので、ここまで。範囲を絞ってください）"
        self._note_shown(name, args, out)
        return out

    def _note_shown(self, name: str, args: dict, out: str) -> None:
        """Remember which lines the search has seen, for part()."""
        if name == "read":
            self.shown.setdefault(self._name(self._file(args["path"])), set()).update(int(n) - 1 for n in re.findall(r"^(\d+)\t", out, re.M))
        elif name == "grep":
            for path, n in re.findall(r"^(.+?):(\d+):", out, re.M):
                self.shown.setdefault(path, set()).add(int(n) - 1)

    def part(self, name: str, text: str, named: set[int]) -> tuple[str, list[str]]:
        """(what is handed over of a long document, its lines): the named or shown lines, with what those lines belong to."""
        lines = text.splitlines()
        keep: set[int] = set()
        for i in named or self.shown.get(name, ()):
            if i < len(lines) and lines[i].strip():
                keep |= _around(lines, i, name.endswith((".yaml", ".yml")))
        out, last = [], -1
        for i in sorted(keep):
            if i > last + 1:
                out.append(f"（{i - last - 1}行を省略）")
            out.append(lines[i])
            last = i
        if last + 1 < len(lines):
            out.append(f"（{len(lines) - last - 1}行を省略）")
        kept = [lines[i] for i in sorted(keep)]
        return "（長い資料なので、関係する行だけを抜き出しています）\n" + "\n".join(out), kept

    # ---- handing over ----
    def take(self, files: list, edit: list) -> tuple[list[dict], list[str], list[str]]:
        """(documents, those whose copy may be edited, names that could not be used)."""
        docs, unusable, names = [], [], {}
        lines: dict[str, set[int]] = {}   # path -> the lines the search named
        paths = []
        for path in map(str, files):
            m = re.fullmatch(r"(.+?):(\d+)(?:-(\d+))?", path)
            if m:
                path = m[1]
                lines.setdefault(path, set()).update(range(int(m[2]) - 1, min(int(m[3] or m[2]), int(m[2]) + MAX_READ)))
            paths.append(path)
        edit = [str(p) for p in edit]
        for path in dict.fromkeys([*paths, *edit]):
            try:
                f = self._file(path)
                digest = self._digest(f)
                text = self._text(f)
            except (OSError, ValueError):
                unusable.append(path)
                continue
            name = names[path] = self._name(f)
            if name in self.docs:
                continue
            given = text
            if len(text) > LONG and path not in edit:   # a copy is corrected everywhere, so all of it is needed
                given, kept = self.part(name, text, lines.get(path, set()))
                if not kept:   # handed over without having been looked at
                    unusable.append(path)
                    continue
                digest = "lines:" + ",".join(sorted({_line_mark(x) for x in kept}))
            self.docs[name], self.seen[name] = text, digest
            docs.append({"id": name, "title": f.name, "text": _hide(given)})
        editable = list(dict.fromkeys(n for n in (names.get(str(p)) for p in edit) if n and Path(n).suffix.lower() in EDITABLE))
        return docs, editable, unusable

    @staticmethod
    def _digest(f: Path) -> str:
        return hashlib.sha256(f.read_bytes()).hexdigest()

    def _same(self, name: str, mark: str) -> bool:
        """Of a long document only the lines that were used have to be there still: task files get new entries all day."""
        f = self._file(name)
        if not mark.startswith("lines:"):
            return self._digest(f) == mark
        return set(mark[6:].split(",")) <= {_line_mark(x) for x in self._text(f).splitlines()}

    def moved(self) -> list[str]:
        """Documents that are no longer what the result was made from."""
        out = []
        for name, digest in self.seen.items():
            try:
                same = self._same(name, digest)
            except (OSError, ValueError):
                same = False
            if not same:
                out.append(name)
        return out

    # ---- the result ----
    def apply(self, made: dict, editable: list[str], may_create: bool) -> dict:
        edits, draft = made["edits"], made["draft"].strip()
        if not edits and not draft:
            raise Refused("成果が空です。")
        if draft and not may_create:
            raise Refused("新しい文書を作ることは許されていません。")
        if MASK in draft or any(MASK in e["after"] for e in edits):
            raise Refused(f"{MASK} は伏せた値の印です。成果に入れず、その値が無いと進めないなら本人に返してください。")
        copies: dict[str, str] = {}
        for e in edits:
            if e["id"] not in editable:
                raise Refused(f"資料 {e['id']} を直すことは許されていません。")
            text = copies.get(e["id"], self.docs[e["id"]])
            before, after = e["before"], e["after"]
            if "\r\n" in text:   # models write plain line ends
                before, after = (re.sub(r"\r?\n", "\r\n", x) for x in (before, after))
            found = text.count(before) if before else 0
            if found != 1:
                raise Refused(f"before が {found} か所に一致しました。1か所だけに当てはまる原文を写してください: {before[:80]}")
            copies[e["id"]] = text.replace(before, after)
        copies = {k: v for k, v in copies.items() if v != self.docs[k]}
        if edits and not copies:
            raise Refused("直した結果が元と同じです。")
        return {"copies": copies, "draft": draft}

    def changes(self, name: str, new: str) -> str:
        diff = difflib.unified_diff(self.docs[name].splitlines(), new.splitlines(), lineterm="", n=0)
        return "\n".join(x for i, x in enumerate(diff) if i > 1 and not x.startswith("@@"))

    def show(self, result: dict) -> str:
        """The result as the check sees it: of a corrected copy, only the lines that changed."""
        parts = [f"## 直した資料 {k}（{k.rsplit('/', 1)[-1]}）\n変わった行（- が元、+ が直した後）:\n{self.changes(k, v)}" for k, v in result["copies"].items()]
        if result["draft"]:
            parts.append("## 新しい文書\n" + result["draft"])
        return _hide("\n\n".join(parts))


def run(desk: Desk, job: dict, ask, tell=lambda stage: None) -> dict:
    """Search, make, check. `ask(stage, given)` is one call to the gateway."""
    tell("find")
    items: list[dict] = []
    for _ in range(MAX_LOOKS):
        answer = ask("find", items)
        if "found" in answer:
            break
        items += answer["output"] + [{"type": "function_call_output", "call_id": c["call_id"], "output": desk.call(c["name"], c["arguments"])}
                                     for c in answer["output"] if c["type"] == "function_call"]
        if (answer.get("turn") or {}).get("cost_microusd", 0) >= WRAP_UP_MICROUSD and items[-1]["type"] == "function_call_output":
            items[-1]["output"] += WRAP_UP
    else:
        return {"outcome": "failed", "message": "資料を探し終えられませんでした", "result": None}
    found = answer["found"]
    docs, editable, unusable = desk.take(found["files"], found["edit"] if job["may_edit"] else [])
    base = {"targets": editable, "inspections": [], "sources": list(desk.docs), "missing": found["missing"], "unusable": unusable}
    if not docs:
        return {**base, "outcome": "handback", "message": found["missing"] or "使える資料が見つかりませんでした", "result": None}
    if sum(len(d["text"]) for d in docs) > MAX_HAND:
        longest = max(docs, key=lambda d: len(d["text"]))["id"]
        return {**base, "outcome": "handback", "message": "資料が長く、1件で使える量を超えるため止めました。範囲を絞って頼み直してください: " + longest, "result": None}
    given = {"documents": docs, "may_edit": editable}

    def end(outcome, message="", result=None):
        if outcome in ("done", "nothing") and (moved := desk.moved()):
            return {**base, "outcome": "changed", "message": "作業中に資料が変わりました: " + "、".join(moved), "result": None}
        return {**base, "outcome": outcome, "message": message, "result": result}

    previous, note, left = None, "", REPAIRS
    while True:
        tell("make")
        made = ask("make", {**given, "previous": previous, "note": note})["made"]
        if made["outcome"] != "work":
            return end(made["outcome"], made["message"])
        result = None
        try:
            result = desk.apply(made, editable, job["may_create"])
        except Refused as ex:
            note = str(ex)
        if result:
            tell("check")
            checked = ask("check", {**given, "result": desk.show(result)})
            base["inspections"].append({"verdict": checked["verdict"], "note": _hide(checked.get("note") or "")[:600]})
            if checked["verdict"] == "pass":
                return end("done", result=result)
            note = checked["note"]
            if checked["verdict"] != "repair":
                return end("handback", note, result)
        if left <= 0:
            return end("handback", note, result)
        left -= 1
        previous = {"edits": made["edits"], "draft": made["draft"]}


def over_cloud(conf: dict, job: dict, spent: dict):
    """Ask the gateway one stage of this job. A passing failure is tried once more."""
    import cloud_link
    turn = str(uuid.uuid4())

    def ask(stage, given):
        for wait in (3, None):
            try:
                answer = cloud_link.ask_ai(conf, "work_step", given, timeout=200, turn=turn, stage=stage, job=job)
                spent.update(cost_microusd=answer["turn"]["cost_microusd"], steps=answer["turn"]["steps"])
                return answer
            except cloud_link.Unavailable:
                if wait is None:
                    raise
                time.sleep(wait)
    return ask


# ---- records of finished jobs ----
def home(ws: Path) -> Path:
    return ws / ".bridge" / "work-jobs"


def _write(f: Path, text: str) -> None:
    f.parent.mkdir(parents=True, exist_ok=True)
    with f.open("w", encoding="utf-8", newline="") as stream:
        stream.write(text)


def save(ws: Path, record: dict) -> None:
    f = home(ws) / record["id"] / "job.json"
    with GATE:
        _write(f.with_suffix(".tmp"), json.dumps(record, ensure_ascii=False, indent=1))
        os.replace(f.with_suffix(".tmp"), f)


def new_id(now):
    return f"{now:%Y%m%d-%H%M%S}-{secrets.token_hex(4)}"


def validate_goal(goal):
    goal = goal.strip()
    if not goal or len(goal) > MAX_GOAL:
        raise ValueError(f"依頼は1〜{MAX_GOAL}文字で書いてください")
    if _hide(goal) != goal:
        raise ValueError("依頼にパスワードやトークンらしい文字があります。除いてから頼んでください")
    return goal


def start(ws: Path, goal: str, conf: dict, *, may_edit=True, may_create=True, now: datetime | None = None, tell=lambda stage: None,
          task: str = "", began=lambda record: None, stop: threading.Event | None = None, reserved=None) -> dict:
    """Do one job and keep its result next to, never over, the originals. Returns the record."""
    import cloud_link
    goal = validate_goal(goal)
    now = now or datetime.now()
    stop = stop or threading.Event()
    desk = Desk(ws)
    if not desk.places:
        raise ValueError("探せる資料がありません")
    job = {"goal": goal, "today": f"{now:%Y-%m-%d}（{'月火水木金土日'[now.weekday()]}）", "folders": desk.folders(), "may_edit": may_edit, "may_create": may_create}
    record = reserved or {"id": new_id(now), "goal": goal, "at": now.isoformat(timespec="seconds"), "state": "running",
              **({"task": task} if task else {}), "may_edit": may_edit, "may_create": may_create}
    folder = home(ws) / record["id"]
    spent: dict = {}
    cloud = over_cloud(conf, job, spent)

    def keep(**fields):
        record.update(fields, **spent)
        save(ws, record)

    def go_on():
        if stop.is_set():
            raise Stopped

    def ask(stage, given):
        go_on()
        answer = cloud(stage, given)
        go_on()
        return answer

    def at(stage):
        with GATE:
            go_on()
            keep(stage=stage, progress=[*record.get("progress", []), stage])
        tell(stage)
    if not reserved:
        keep()
    began(record)
    try:
        try:
            end = run(desk, job, ask, at)
        except cloud_link.JobTooLong as ex:
            end = {"outcome": "handback", "message": str(ex), "result": None, "sources": list(desk.docs)}
        result = end.pop("result") or {"copies": {}, "draft": ""}
        for name, text in result["copies"].items():
            _write(folder / "copies" / name, text)
        if result["draft"]:
            _write(folder / "draft.md", result["draft"] + "\n")
        with GATE:   # a stop pressed before this line wins
            go_on()
            keep(state=end.pop("outcome"), **end, draft=bool(result["draft"]), changes={k: desk.changes(k, v) for k, v in result["copies"].items()},
                 versions={k: desk.seen[k] for k in result["copies"]}, seen=dict(desk.seen), ended=datetime.now().isoformat(timespec="seconds"))
    except (Stopped, KeyboardInterrupt) as ex:
        with GATE:   # the screen may have put this record away already
            kept = json.loads((folder / "job.json").read_text(encoding="utf-8"))
            record.update(kept, state="stopped", message="途中で止めました")
            keep()
        if isinstance(ex, KeyboardInterrupt):
            raise
    except BaseException as ex:
        keep(state="failed", message=str(ex) if isinstance(ex, RuntimeError) else
             "DayShirube Cloud につながらないか、ファイルを保存できませんでした" if isinstance(ex, OSError) else type(ex).__name__)
        raise
    return record


def records(ws: Path) -> list[dict]:
    out = []
    with GATE:
        for f in sorted(home(ws).glob("*/job.json"), reverse=True):
            try:
                out.append(json.loads(f.read_text(encoding="utf-8")))
            except (OSError, ValueError):
                continue
    return out
