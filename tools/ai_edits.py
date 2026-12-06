"""AI（Claude Code）の会話ごとの変更: その会話で Edit・Write などのツールが直したファイルと、1回ごとの差分・会話の前と今の差分。

tasks.py serve の /api/code（action=ai_session / ai_file）から呼ぶ。~/.claude の記録を読むだけ（書き換えない）。
- 1回ごとの差分: 会話の記録（projects/<フォルダ>/<会話>.jsonl）のツールの結果に残る structuredPatch と、old_string / new_string
- 会話の前の中身: Claude Code が編集の前に取っておく控え（~/.claude/file-history/<会話>/）。無ければ最初の編集の originalFile
- Bash（sed・スクリプト）で直したものは記録に残らないので出ない（その分は Git の差分＝「変更」タブで見る）
"""
from __future__ import annotations

import json
import re
from pathlib import Path

CLAUDE_HOME = Path.home() / ".claude"
SID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
EDIT_TOOLS = {"Edit", "Write", "MultiEdit", "NotebookEdit"}
MAX_TEXT = 2_000_000


def _homes() -> list[Path]:
    """Claude Code の設定フォルダ: 既定（~/.claude）と、追加した接続（tools/claude_accounts.py。~/.local/share/bridge/claude-accounts/<ID>）"""
    extra = Path.home() / ".local" / "share" / "bridge" / "claude-accounts"
    return [CLAUDE_HOME, *sorted(p for p in extra.glob("claude-*") if p.is_dir())]


def _home(sid: str) -> Path:
    """会話の記録がある設定フォルダ（会話 ID は接続をまたいで重ならない）。見つからなければ既定"""
    if not SID_RE.match(sid or ""):
        raise ValueError("会話の指定が不正です")
    for home in _homes():
        root = home / "projects"
        if next(root.glob(f"*/{sid}.jsonl"), None) or next(root.glob(f"*/{sid}/**/*.jsonl"), None):
            return home
    return CLAUDE_HOME


def _files(sid: str) -> list[Path]:
    """会話の記録（本体と、サブエージェントの分）"""
    root = _home(sid) / "projects"
    main = sorted(root.glob(f"*/{sid}.jsonl"))
    subs = sorted(root.glob(f"*/{sid}/**/*.jsonl"))
    if not main and not subs:
        raise FileNotFoundError("会話の記録が見つかりません")
    return main + subs


def _read(sid: str) -> dict:
    """会話の記録から、編集の一覧と、ファイルごとの最初の控えを集める"""
    uses, edits, backups, meta = {}, [], {}, {"title": None, "first": None, "cwd": None, "start": None, "end": None}
    for f in _files(sid):
        sub = f.stem != sid
        with f.open(encoding="utf-8", errors="replace") as fh:
            for line in fh:
                try:
                    j = json.loads(line)
                except Exception:
                    continue
                t, ts = j.get("type"), j.get("timestamp")
                if ts and not sub:
                    meta["start"] = meta["start"] or ts
                    meta["end"] = ts
                meta["cwd"] = meta["cwd"] or j.get("cwd")
                if t in ("custom-title", "agent-name") and not sub:
                    meta["title"] = j.get("customTitle") or j.get("agentName") or meta["title"]
                elif t == "assistant":
                    for c in (j.get("message") or {}).get("content") or []:
                        if isinstance(c, dict) and c.get("type") == "tool_use" and c.get("name") in EDIT_TOOLS:
                            uses[c.get("id")] = {"tool": c["name"], "input": c.get("input") or {}, "time": ts, "sub": sub}
                elif t == "user":
                    content = (j.get("message") or {}).get("content")
                    if not sub and not meta["first"] and isinstance(content, str) and not content.lstrip().startswith("<"):
                        meta["first"] = re.sub(r"\s+", " ", content).strip()[:160]
                    for c in content if isinstance(content, list) else []:
                        if not (isinstance(c, dict) and c.get("type") == "tool_result" and c.get("tool_use_id") in uses):
                            continue
                        u = uses.pop(c["tool_use_id"])
                        r = j.get("toolUseResult") if isinstance(j.get("toolUseResult"), dict) else {}
                        inp = u["input"]
                        path = r.get("filePath") or inp.get("file_path") or inp.get("notebook_path") or ""
                        if not path:
                            continue
                        err = bool(c.get("is_error")) or not r
                        edits.append({"path": path, "tool": u["tool"], "time": u["time"], "sub": u["sub"], "error": err,
                                      "kind": r.get("type") or ("update" if u["tool"] != "Write" else "create"),
                                      "patch": r.get("structuredPatch") or [],
                                      "old": inp.get("old_string") if u["tool"] == "Edit" else None,
                                      "new": inp.get("new_string") if u["tool"] == "Edit" else (inp.get("content") if u["tool"] == "Write" else None),
                                      "edits": inp.get("edits") if u["tool"] == "MultiEdit" else None,
                                      "original": r.get("originalFile")})
                elif t in ("file-history-snapshot", "file-history-delta"):
                    items = (j.get("snapshot") or {}).get("trackedFileBackups") or {} if t == "file-history-snapshot" else {j.get("trackingPath"): j.get("backup") or {}}
                    for p, b in items.items():
                        if not p or not isinstance(b, dict):
                            continue
                        cur = backups.get(p)
                        if cur is None or (b.get("version") or 0) < (cur.get("version") or 0):
                            backups[p] = b
    edits.sort(key=lambda e: e["time"] or "")
    return {"meta": meta, "edits": edits, "backups": backups}


def _abs(cwd: str | None, p: str) -> str:
    q = Path(p)
    return str(q if q.is_absolute() else Path(cwd or "/") / q)


def session(sid: str) -> dict:
    """会話で直したファイルの一覧（ファイルごとの回数・最初と最後の時刻・新しく作ったか）と、1回ごとの編集"""
    d = _read(sid)
    files = {}
    for i, e in enumerate(d["edits"]):
        e["path"] = _abs(d["meta"]["cwd"], e["path"])
        f = files.setdefault(e["path"], {"path": e["path"], "count": 0, "first": e["time"], "last": e["time"], "created": False, "errors": 0})
        if e["error"]:
            f["errors"] += 1
            continue
        f["count"] += 1
        f["last"] = e["time"]
        if f["count"] == 1 and e["kind"] == "create":
            f["created"] = True
    for f in files.values():
        p = Path(f["path"])
        f["exists"] = p.exists()
        try:
            f["mtime_after"] = p.exists() and d["meta"]["end"] is not None and _iso_mtime(p) > d["meta"]["end"]
        except Exception:
            f["mtime_after"] = False
    out = [f for f in files.values() if f["count"]]
    out.sort(key=lambda f: f["first"] or "")
    slim = [{"i": i, "path": e["path"], "tool": e["tool"], "time": e["time"], "sub": e["sub"], "kind": e["kind"],
             "add": sum(1 for h in e["patch"] for ln in h.get("lines", []) if ln.startswith("+")),
             "del": sum(1 for h in e["patch"] for ln in h.get("lines", []) if ln.startswith("-"))}
            for i, e in enumerate(d["edits"]) if not e["error"]]
    return {"id": sid, **d["meta"], "files": out, "edits": slim}


def _iso_mtime(p: Path) -> str:
    import datetime as dt
    return dt.datetime.fromtimestamp(p.stat().st_mtime, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def _read_text(p: Path) -> str | None:
    try:
        with p.open("rb") as stream:
            b = stream.read(MAX_TEXT + 1)
    except OSError:
        return None
    if len(b) > MAX_TEXT:
        return "（大きすぎるファイルなので出しません。2MB まで）\n"
    if b"\0" in b[:8000]:
        return "（バイナリのファイルなので出しません）\n"
    return b.decode("utf-8", "replace").replace("\r\n", "\n")


def file_diff(sid: str, path: str) -> dict:
    """会話の前の中身と今の中身（会話でそのファイルを直した場合だけ）。1回ごとの編集（前後の断片）も付ける"""
    d = _read(sid)
    edits = [e for e in d["edits"] if _abs(d["meta"]["cwd"], e["path"]) == path and not e["error"]]
    if not edits:
        raise FileNotFoundError("この会話では、このファイルを直していません")
    before, src = None, ""
    b = d["backups"].get(path) or {}
    if b.get("backupFileName"):
        before, src = _read_text(_home(sid) / "file-history" / sid / Path(b["backupFileName"]).name), "控え"
    elif b and b.get("backupFileName") is None and edits[0]["kind"] == "create":
        before, src = "", "新しく作ったファイル"
    if before is None and edits[0]["original"] is not None:
        before, src = str(edits[0]["original"]).replace("\r\n", "\n"), "最初の編集の記録"
        if len(before.encode("utf-8", "replace")) > MAX_TEXT:
            before = "（大きすぎるファイルなので出しません。2MB まで）\n"
    if before is None and edits[0]["kind"] == "create":
        before, src = "", "新しく作ったファイル"
    now = _read_text(Path(path))
    steps = []
    for e in edits:
        if e["tool"] == "Edit":
            steps.append({"tool": "Edit", "time": e["time"], "old": e["old"] or "", "new": e["new"] or ""})
        elif e["tool"] == "MultiEdit":
            for x in e["edits"] or []:
                steps.append({"tool": "MultiEdit", "time": e["time"], "old": x.get("old_string") or "", "new": x.get("new_string") or ""})
        else:   # Write・NotebookEdit: 差分の断片（structuredPatch）から前後を組み立てる
            old = "\n".join(ln[1:] for h in e["patch"] for ln in h.get("lines", []) if not ln.startswith("+"))
            new = "\n".join(ln[1:] for h in e["patch"] for ln in h.get("lines", []) if not ln.startswith("-"))
            steps.append({"tool": e["tool"], "time": e["time"], "old": old if e["patch"] else "", "new": new if e["patch"] else (e["new"] or "")})
    for s in steps:
        for k in ("old", "new"):
            if len(s[k]) > 200_000:
                s[k] = s[k][:200_000] + "\n…（長いので省略）"
    return {"id": sid, "path": path, "before": before, "before_src": src, "now": now, "exists": now is not None,
            "end": d["meta"]["end"], "changed_after": Path(path).exists() and d["meta"]["end"] is not None and _iso_mtime(Path(path)) > d["meta"]["end"],
            "steps": steps}
