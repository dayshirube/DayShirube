"""会話の変更（カードの「± 差分」）を、引き継ぎで AI が替わった会話でもまとめて出す。

1つの会話の中で Claude Code と Codex を引き継いで使うと、変更の記録が AI ごとに分かれる。
- Claude Code: ~/.claude の会話の記録（tools/ai_edits.py）。AI のセッションごと
- Codex: DayShirube が残した記録（tools/codex_edits.py）。DayShirube の会話ごと
ここでは、会話のすべての区間の記録を集めて、ファイルごと・時刻順に1つにまとめる。返す形は ai_edits と同じ。
"""
from __future__ import annotations

from pathlib import Path

import ai_edits
import codex_edits

AGENT_LABEL = {"claude": "Claude Code", "codex": "Codex", "bridge-ai": "DayShirube AI", "codex-api": "Codex（API キー）", "antigravity": "Antigravity"}


def _sources(base: Path, claude_ids: list[str], codex_ids: list[str]) -> list[tuple[str, str]]:
    out = [("codex", s) for s in dict.fromkeys(codex_ids) if codex_edits.has(base, s)]
    out += [("claude", s) for s in dict.fromkeys(claude_ids) if ("claude", s) not in out]
    return out


def _session(base: Path, agent: str, sid: str) -> dict | None:
    try:
        return codex_edits.session(base, sid) if agent == "codex" else ai_edits.session(sid)
    except (FileNotFoundError, ValueError):
        return None


def _file(base: Path, agent: str, sid: str, path: str) -> dict | None:
    try:
        return codex_edits.file_diff(base, sid, path) if agent == "codex" else ai_edits.file_diff(sid, path)
    except (FileNotFoundError, ValueError):
        return None


def session(base: Path, sid: str, claude_ids: list[str], codex_ids: list[str]) -> dict:
    got = [(a, r) for a, s in _sources(base, claude_ids, codex_ids) if (r := _session(base, a, s))]
    if not got:
        raise FileNotFoundError("会話の記録が見つかりません")
    if len(got) == 1:
        return got[0][1]
    files: dict[str, dict] = {}
    edits = []
    for agent, r in got:
        for f in r["files"]:
            m = files.get(f["path"])
            if not m:
                files[f["path"]] = dict(f)
                continue
            m["count"] += f["count"]
            m["errors"] = m.get("errors", 0) + f.get("errors", 0)
            m["mtime_after"] = m.get("mtime_after") and f.get("mtime_after")
            if (f.get("first") or "") < (m.get("first") or ""):
                m["first"], m["created"] = f["first"], f.get("created", False)
            m["last"] = max(m.get("last") or "", f.get("last") or "")
        edits += [{**e, "agent": r.get("agent") or agent} for e in r["edits"]]
    edits.sort(key=lambda e: e.get("time") or "")
    for i, e in enumerate(edits):
        e["i"] = i
    starts = [r.get("start") for _, r in got if r.get("start")]
    ends = [r.get("end") for _, r in got if r.get("end")]
    head = min(got, key=lambda x: x[1].get("start") or "~")[1]
    return {"id": sid, "title": head.get("title"), "first": head.get("first"), "cwd": head.get("cwd"),
            "start": min(starts) if starts else None, "end": max(ends) if ends else None,
            "files": sorted(files.values(), key=lambda f: f.get("first") or ""), "edits": edits,
            "agents": [r.get("agent") or a for a, r in got]}


def file_diff(base: Path, sid: str, path: str, claude_ids: list[str], codex_ids: list[str]) -> dict:
    got = [(a, r) for a, s in _sources(base, claude_ids, codex_ids) if (r := _file(base, a, s, path))]
    if not got:
        raise FileNotFoundError("この会話では、このファイルを直していません")
    if len(got) == 1:
        return got[0][1]
    first = min(got, key=lambda x: (x[1]["steps"][0].get("time") or "") if x[1]["steps"] else "~")
    last = max(got, key=lambda x: x[1].get("end") or "")[1]
    lab = lambda a, r: AGENT_LABEL.get(r.get("agent") or a, r.get("agent") or a)   # DayShirube が記録した分は Codex・Antigravity のどちらか
    steps = sorted(({**s, "tool": f"{s['tool']}（{lab(a, r)}）"} for a, r in got for s in r["steps"]),
                   key=lambda s: s.get("time") or "")
    return {"id": sid, "path": path, "before": first[1]["before"],
            "before_src": f"{first[1]['before_src']}（{lab(*first)}）",
            "now": last["now"], "exists": last["exists"], "end": last.get("end"), "changed_after": last.get("changed_after"),
            "steps": steps}
