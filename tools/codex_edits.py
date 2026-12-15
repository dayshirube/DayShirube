"""Codex の会話で直したファイルの中身の差分を、Bridge 側で作る。

Codex の `exec --json` は、ファイルの変更の中身を出力に含めない。シェルのコマンドで直接書き換えると、
`file_change` の記録自体が出ない。そこで返事の始めに作業フォルダの文字のファイルを覚えておき、
コマンドやファイルの変更が終わるたびにフォルダを見直して、変わったファイルの前後の差分を作る。
できたイベントは Claude の Edit・Write と同じ形（path・add・del・hunks）なので、画面の
「この返事で作った・直した資料」のカードと、ツールの行の小さな差分にそのまま出る。

大きなフォルダでは、覚えるファイルの数・大きさに上限がある。上限を超えた分は、変わったことと
パスだけを出す（中身の差分は出さない）。
"""
from __future__ import annotations

import difflib
import json
import os
import re
import time
from pathlib import Path

SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "__pycache__", ".mypy_cache", ".pytest_cache",
             ".next", ".cache", "dist", "build", "target", ".terraform",
             ".bridge", "chat_logs"}   # 最後の2つは Bridge 自身が書く生成物（会話の記録など）
MAX_FILES = 6000             # 見るファイルの数
MAX_BYTES = 512 * 1024       # 中身を覚える1ファイルの大きさ
MAX_TOTAL = 64 * 1024 * 1024  # 中身を覚える合計
MAX_SCAN_SEC = 2.0           # 1回の見直しにかける時間
HUNK_LINES, HUNK_CHARS, MAX_HUNKS = 80, 8000, 8


def _text(p: Path, size: int) -> str | None:
    if size > MAX_BYTES:
        return None
    try:
        b = p.read_bytes()
    except OSError:
        return None
    if b"\0" in b[:4096]:
        return None
    try:
        return b.decode("utf-8")
    except UnicodeDecodeError:
        return None


def _cut(t: str) -> str:
    ls = t.splitlines()
    if len(t) <= HUNK_CHARS and len(ls) <= HUNK_LINES:
        return t
    return "\n".join(t[:HUNK_CHARS].splitlines()[:HUNK_LINES]) + "\n…（長いので省略）"


def hunks(old: str, new: str) -> dict:
    """前後の文から、増えた・減った行の数と、直した所ごとの前後（画面の chatMiniDiff が読む形）"""
    a, b = old.splitlines(), new.splitlines()
    add = dele = 0
    out = []
    for grp in difflib.SequenceMatcher(None, a, b, autojunk=False).get_grouped_opcodes(2):
        for tag, i1, i2, j1, j2 in grp:
            if tag in ("replace", "delete"):
                dele += i2 - i1
            if tag in ("replace", "insert"):
                add += j2 - j1
        if len(out) < MAX_HUNKS:
            i1, i2, j1, j2 = grp[0][1], grp[-1][2], grp[0][3], grp[-1][4]
            out.append({"old": _cut("\n".join(a[i1:i2])), "new": _cut("\n".join(b[j1:j2]))})
    return {"add": add, "del": dele, "hunks": out}


class Watch:
    """1回の返事のあいだ、作業フォルダの変化を見る。"""

    def __init__(self, cwd: str | Path):
        self.root = Path(cwd).resolve()
        self.start = time.time()
        self.total = 0
        self.stat, self.complete = self._scan()
        self.body: dict[str, str | None] = {}
        for p, (_, size) in self.stat.items():
            self.body[p] = self._remember(Path(p), size)

    def _remember(self, p: Path, size: int) -> str | None:
        if self.total + size > MAX_TOTAL:
            return None
        t = _text(p, size)
        if t is not None:
            self.total += size
        return t

    def _scan(self) -> tuple[dict[str, tuple[int, int]], bool]:
        out: dict[str, tuple[int, int]] = {}
        t0 = time.monotonic()
        for d, dirs, files in os.walk(self.root):
            dirs[:] = sorted(x for x in dirs if x not in SKIP_DIRS)
            for f in files:
                p = os.path.join(d, f)
                try:
                    s = os.stat(p, follow_symlinks=False)
                except OSError:
                    continue
                if not os.path.isfile(p) or os.path.islink(p):
                    continue
                out[p] = (s.st_mtime_ns, s.st_size)
                if len(out) >= MAX_FILES or time.monotonic() - t0 > MAX_SCAN_SEC:
                    return out, False
        return out, True

    def check(self, extra: list[str] | None = None, emit: bool = True) -> list[dict]:
        """前に見たときから変わったファイルごとに、Bridge 共通の tool イベントを返す。
        extra は Codex の file_change が名指ししたパス（作業フォルダの外も含む）。
        emit=False は、Codex が考えている間など、コマンドの外で変わった分を覚え直すだけ（本人や別のプログラムの
        書き換えを Codex の変更に数えないため）。イベントの _old・_new は会話の記録（record）用で、画面には送らない。"""
        now, done = self._scan()
        named = {str(Path(p).resolve()) for p in extra or []}
        for p in named:
            try:
                s = os.stat(p)
                now[p] = (s.st_mtime_ns, s.st_size)
            except OSError:
                pass
        events = []
        for p, st in now.items():
            if self.stat.get(p) == st:
                continue
            known = p in self.stat
            if not known and not self.complete and st[0] < self.start * 1e9 and p not in named:
                continue   # 最初に見きれなかった古いファイル（今回は触っていない）
            new_t = self._remember(Path(p), st[1])
            old_t = self.body.get(p) if known else ("" if self.complete or st[0] >= self.start * 1e9 else None)
            self.stat[p], self.body[p] = st, new_t
            if not emit:
                continue
            made = not known and old_t == ""
            ev = {"k": "tool", "name": "Write" if made else "Edit", "text": p, "path": p, "_old": old_t, "_new": new_t}
            if p not in named:
                ev["guess"] = True   # seen in the folder, not named by the agent: another chat may have written it
            if old_t is not None and new_t is not None and old_t != new_t:
                ev.update(hunks(old_t, new_t))
            elif old_t is not None and new_t is not None:
                continue   # 中身は同じ（日時だけ変わった）
            events.append(ev)
        for p in [p for p in self.stat if p not in now and p.startswith(str(self.root))]:
            if done:   # 見きれていないだけのことがあるので、全部見られたときだけ「消した」とみなす
                self.stat.pop(p, None)
                self.body.pop(p, None)
                if emit:
                    events.append({"k": "tool", "name": "Delete", "text": p, "path": p, **({} if p in named else {"guess": True})})
        return events


# ================= 会話ごとの変更の記録（カードの「± 差分」= ai-edits.js の openAiSession が読む） =================
# <chat_logs>/edits/<会話>.json に、ファイルごとの「会話の前の中身」と、1回ごとの前後（直した所ごと）を残す。
# 形は ai_edits.session・file_diff（Claude Code 用）と同じ返り値にそろえる。
MAX_STEP = 200_000


def _now_iso() -> str:
    import datetime as dt
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def _store(base: Path, sid: str) -> Path:
    if not re.match(r"^[\w.-]{1,80}$", sid or "") or sid.startswith("."):
        raise ValueError("会話の指定が不正です")
    return Path(base) / "edits" / f"{sid}.json"


def _load(base: Path, sid: str) -> dict | None:
    f = _store(base, sid)
    try:
        return json.loads(f.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def has(base: Path, sid: str) -> bool:
    try:
        return _store(base, sid).exists()
    except ValueError:
        return False


def record(base: Path, sid: str, cwd: str, title: str | None, events: list[dict], agent: str = "codex") -> None:
    """Watch.check のイベントを会話の記録に足す（_old・_new を使う）。"""
    evs = [e for e in events if e.get("path") and e.get("name") != "Delete"]
    if not evs or not sid:
        return
    d = _load(base, sid) or {"id": sid, "title": title, "cwd": cwd, "start": None, "end": None, "files": {}, "edits": []}
    d.setdefault("agent", agent)   # 最初に記録した AI（Codex・Antigravity）。画面のラベル用
    t = _now_iso()
    d["start"] = d["start"] or t
    d["end"] = t
    for e in evs:
        p, old, new = e["path"], e.get("_old"), e.get("_new")
        f = d["files"].setdefault(p, {"before": old, "created": e["name"] == "Write", "first": t})
        f["last"] = t
        steps = []
        if old is not None and new is not None:
            a, b = old.splitlines(), new.splitlines()
            for grp in difflib.SequenceMatcher(None, a, b, autojunk=False).get_grouped_opcodes(2):
                i1, i2, j1, j2 = grp[0][1], grp[-1][2], grp[0][3], grp[-1][4]
                steps.append({"old": "\n".join(a[i1:i2])[:MAX_STEP], "new": "\n".join(b[j1:j2])[:MAX_STEP]})
        d["edits"].append({"path": p, "time": t, "tool": e["name"], "kind": "create" if e["name"] == "Write" else "update",
                           "add": e.get("add", 0), "del": e.get("del", 0), "steps": steps})
    f = _store(base, sid)
    f.parent.mkdir(parents=True, exist_ok=True)
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
    tmp.replace(f)


def _mtime_after(p: Path, end: str | None) -> bool:
    import datetime as dt
    try:
        return bool(end) and p.exists() and dt.datetime.fromtimestamp(p.stat().st_mtime, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z" > end
    except OSError:
        return False


def session(base: Path, sid: str) -> dict:
    d = _load(base, sid)
    if not d:
        raise FileNotFoundError("この会話の変更の記録が見つかりません")
    files = []
    for p, f in d["files"].items():
        n = sum(1 for e in d["edits"] if e["path"] == p)
        files.append({"path": p, "count": n, "first": f.get("first"), "last": f.get("last"), "created": f.get("created", False),
                      "errors": 0, "exists": Path(p).exists(), "mtime_after": _mtime_after(Path(p), d.get("end"))})
    files.sort(key=lambda f: f["first"] or "")
    edits = [{"i": i, "path": e["path"], "tool": e["tool"], "time": e["time"], "sub": False, "kind": e["kind"], "add": e["add"], "del": e["del"]}
             for i, e in enumerate(d["edits"])]
    return {"id": sid, "title": d.get("title"), "first": d.get("title"), "cwd": d.get("cwd"), "start": d.get("start"), "end": d.get("end"),
            "files": files, "edits": edits, "agent": d.get("agent") or "codex"}


def file_diff(base: Path, sid: str, path: str) -> dict:
    d = _load(base, sid)
    f = (d or {}).get("files", {}).get(path)
    if not f:
        raise FileNotFoundError("この会話では、このファイルを直していません")
    before = f.get("before")
    src = "新しく作ったファイル" if f.get("created") else "会話の前の中身（Bridge が覚えた分）"
    if before is None:
        before, src = "（大きすぎる・文字でないファイルなので、会話の前の中身は覚えていません）\n", "覚えていない"
    p = Path(path)
    now = None
    if p.exists():
        b = p.read_bytes() if p.stat().st_size <= 2_000_000 else None
        now = ("（大きすぎるファイルなので出しません。2MB まで）\n" if b is None else "（文字でないファイルなので出しません）\n" if b"\0" in b[:8000]
               else b.decode("utf-8", "replace").replace("\r\n", "\n"))
    steps = [{"tool": e["tool"], "time": e["time"], **s} for e in d["edits"] if e["path"] == path for s in (e["steps"] or [{"old": "", "new": ""}])]
    return {"id": sid, "path": path, "before": before, "before_src": src, "now": now, "exists": now is not None,
            "end": d.get("end"), "changed_after": _mtime_after(p, d.get("end")), "steps": steps, "agent": d.get("agent") or "codex"}
