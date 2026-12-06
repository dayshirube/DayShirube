"""その日の実績（AI と作業していた時間帯）を、Claude Code と Codex の会話の記録から作る。

- Claude Code: ~/.claude/projects/<フォルダ>/<会話>.jsonl（サブエージェントは親の会話に合算）
- Codex: ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl（CODEX_HOME があればその下）
画面のチャット・ターミナル・デスクトップアプリのどれで使った会話も同じに数える。
やりとりの時刻を会話ごとに並べ、GAP_MIN 分より空いたら区切る。読むだけで、新しいファイルは作らない。
"""
from __future__ import annotations

import datetime as dt
import json
import os
from pathlib import Path

GAP_MIN = 15      # これより間が空いたら別の帯にする
MIN_LEN = 5       # 1回だけのやりとりも、この長さの帯にする
_CACHE: dict[str, tuple] = {}   # ファイル → (mtime, size, 会話の情報)


def _local(ts: str) -> dt.datetime | None:
    try:
        return dt.datetime.fromisoformat(ts.replace("Z", "+00:00")).astimezone().replace(tzinfo=None)
    except (ValueError, AttributeError):
        return None


def _text(content) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return " ".join(c.get("text", "") for c in content if isinstance(c, dict) and c.get("type") in ("text", "input_text"))
    return ""


def _title(t: str) -> str | None:
    t = " ".join(str(t or "").split())
    return t[:60] if t and not t.startswith("<") and "AGENTS.md instructions" not in t[:40] else None


def _parse_claude(f: Path) -> dict:
    out = {"times": [], "cwd": None, "title": None}
    with f.open(encoding="utf-8", errors="replace") as fh:
        for line in fh:
            if '"timestamp"' not in line or ('"type":"user"' not in line and '"type":"assistant"' not in line):
                continue
            try:
                o = json.loads(line)
            except ValueError:
                continue
            if o.get("type") not in ("user", "assistant") or not (t := _local(o.get("timestamp") or "")):
                continue
            out["times"].append(t)
            out["cwd"] = out["cwd"] or o.get("cwd")
            if not out["title"] and o["type"] == "user" and not o.get("isMeta"):
                out["title"] = _title(_text((o.get("message") or {}).get("content")))
    return out


def _parse_codex(f: Path) -> dict:
    out = {"times": [], "cwd": None, "title": None}
    with f.open(encoding="utf-8", errors="replace") as fh:
        for line in fh:
            try:
                o = json.loads(line)
            except ValueError:
                continue
            p = o.get("payload") or {}
            if o.get("type") == "session_meta":
                out["cwd"] = p.get("cwd")
                continue
            if o.get("type") not in ("response_item", "event_msg") or not (t := _local(o.get("timestamp") or "")):
                continue
            out["times"].append(t)
            if not out["title"] and p.get("type") == "user_message":
                out["title"] = _title(p.get("message"))
            elif not out["title"] and p.get("type") == "message" and p.get("role") == "user":
                out["title"] = _title(_text(p.get("content")))
    return out


_DISK: dict = {"path": None, "dirty": False}


def use_disk_cache(path: Path) -> None:
    """読んだ結果をファイルにも残す（コマンドを何度も動かすふりかえりの集計用）。読み直すのは変わった記録だけ。"""
    if _DISK["path"] == path:
        return
    _DISK["path"] = path
    try:
        for k, (mt, sz, x) in json.loads(path.read_text(encoding="utf-8")).items():
            if k not in _CACHE:
                _CACHE[k] = (mt, sz, {**x, "times": [dt.datetime.fromisoformat(t) for t in x["times"]]})
    except (OSError, ValueError, TypeError, KeyError):
        pass


def save_disk_cache() -> None:
    path = _DISK["path"]
    if not path or not _DISK["dirty"]:
        return
    out = {}
    for k, (mt, sz, x) in list(_CACHE.items()):   # 別のスレッドが記録を読んで足す最中でも落ちないよう、写しを回す
        if Path(k).exists():   # 消えた記録は落とす。時刻は分まで（帯は分で作る）
            out[k] = (mt, sz, {**x, "times": sorted({t.strftime("%Y-%m-%dT%H:%M") for t in x["times"]})})
    try:
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)
        _DISK["dirty"] = False
    except OSError:
        pass


def _read(f: Path, parse) -> dict:
    st = f.stat()
    c = _CACHE.get(str(f))
    if not c or c[0] != st.st_mtime or c[1] != st.st_size:
        c = (st.st_mtime, st.st_size, parse(f))
        _CACHE[str(f)] = c
        _DISK["dirty"] = True
    return c[2]


def _segments(times: list[dt.datetime], day: dt.date) -> list[tuple[int, int]]:
    mins = sorted({t.hour * 60 + t.minute for t in times if t.date() == day})
    segs: list[list[int]] = []
    for m in mins:
        if segs and m - segs[-1][1] <= GAP_MIN:
            segs[-1][1] = m
        else:
            segs.append([m, m])
    return [(s, min(1440, max(e + 1, s + MIN_LEN))) for s, e in segs]


def day_activity(day: dt.date, claude_home: Path, codex_home: Path, titles: dict | None = None,
                 folders: list[dict] | None = None, accounts: list[tuple[str, Path, str]] | None = None) -> list[dict]:
    """day の作業の帯。[{s, e（分）, title, session, agent, cwd, project}]。s の順。"""
    return days_activity([day], claude_home, codex_home, titles, folders, accounts)[day]


def days_activity(days: list[dt.date], claude_home: Path, codex_home: Path, titles: dict | None = None,
                  folders: list[dict] | None = None, accounts: list[tuple[str, Path, str]] | None = None) -> dict[dt.date, list[dict]]:
    """いくつかの日の作業の帯をまとめて作る（記録は1回ずつしか読まない。ふりかえりの計画と実績用）。{日: 帯の一覧}
    accounts: 追加した接続 [(種類 "claude"・"codex", 設定フォルダ, 接続 ID)]。帯の agent は接続 ID になる"""
    if not days:
        return {}
    since = dt.datetime.combine(min(days), dt.time()).timestamp()
    sessions: dict[str, dict] = {}

    def add(sid: str, agent: str, x: dict):
        o = sessions.setdefault(sid, {"agent": agent, "times": [], "cwd": None, "title": None})
        o["times"] += x["times"]
        o["cwd"] = o["cwd"] or x["cwd"]
        o["title"] = o["title"] or x["title"]

    def read_claude(home: Path, agent: str):
        root = home / "projects"
        if not root.is_dir():
            return
        for f in root.glob("*/**/*.jsonl"):
            if f.stat().st_mtime < since:
                continue
            rel = f.relative_to(root).parts
            x = _read(f, _parse_claude)
            if len(rel) > 2:   # サブエージェント: 時刻だけ親の会話に足す
                x = {**x, "cwd": None, "title": None}
            add(rel[1].removesuffix(".jsonl"), agent, x)

    dirs = sorted({d + dt.timedelta(days=k) for d in days for k in (-1, 0)})   # 日付のフォルダは UTC で切られることがあるので前日も見る

    def read_codex(home: Path, agent: str):
        croot = home / "sessions"
        for d in dirs:
            dd = croot / f"{d.year:04d}" / f"{d.month:02d}" / f"{d.day:02d}"
            if not dd.is_dir():
                continue
            for f in dd.glob("rollout-*.jsonl"):
                if f.stat().st_mtime < since:
                    continue
                add(f.stem[-36:], agent, _read(f, _parse_codex))

    read_claude(claude_home, "claude")
    read_codex(codex_home, "codex")
    for kind, home, agent in accounts or []:
        (read_claude if kind == "claude" else read_codex)(home, agent)

    homes = sorted(((Path(os.path.expanduser(str(x.get("path") or ""))).resolve(), x.get("project")) for x in folders or [] if x.get("path")),
                   key=lambda p: -len(str(p[0])))
    out: dict[dt.date, list[dict]] = {d: [] for d in days}
    project_of: dict[str, str | None] = {}   # 同じフォルダの会話が多いので、フォルダごとに1回だけ調べる
    for sid, o in sessions.items():
        cwd = o["cwd"]
        project = None
        if cwd:
            if cwd not in project_of:
                c = Path(cwd).resolve()
                project_of[cwd] = next((p for h, p in homes if c == h or h in c.parents), None)
            project = project_of[cwd]
        title = (titles or {}).get(sid) or o["title"] or (Path(cwd).name if cwd else "（無題）")
        for day in days:
            for s, e in _segments(o["times"], day):
                out[day].append({"s": s, "e": e, "title": title, "session": sid, "agent": o["agent"], "cwd": cwd, "project": project})
    save_disk_cache()
    return {d: sorted(v, key=lambda x: (x["s"], x["e"])) for d, v in out.items()}
