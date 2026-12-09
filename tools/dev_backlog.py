"""本体に溜まった未コミットの変更を、直した会話ごとにまとめてコミットする（tasks.py dev-backlog）。

- 会話ごとの編集の記録（Claude Code は ~/.claude、Codex は <chat_logs>/edits/）から、ファイルを最後に直した会話を探す。
- 稼働中の会話が直したファイルと、直近（QUIET 秒）に書き換わったファイルは「作業中」として残す。
- どの会話の記録にも無いファイルは、--include-unknown を付けたときだけ1つにまとめてコミットする。
コミットはファイル単位（中身全体）。push はしない。
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import chat_development

QUIET = 10 * 60
UNKNOWN = "会話の記録が無い変更"


def _title(text: str) -> str:
    text = " ".join(str(text).split())
    return text if len(text) <= 40 else text[:39] + "…"


def sessions(chat_logs: Path, claude_all, rows: list[dict]) -> list[dict]:
    """会話ごとの {id, title, end, files: 絶対パスの集合}。新しい順。"""
    titles = {r["id"]: r.get("title") for r in rows if r.get("id")}
    out = []
    for o in claude_all():
        if o.get("edits"):
            out.append({"id": o["id"], "title": _title(titles.get(o["id"]) or o.get("title") or o.get("first") or o["id"][:8]),
                        "end": o.get("end") or "", "files": set(o["edits"])})
    for path in sorted((Path(chat_logs) / "edits").glob("*.json")):
        try:
            d = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        files = {e["path"] for e in d.get("edits", []) if e.get("path")}
        if files:
            out.append({"id": d.get("id") or path.stem, "title": _title(titles.get(path.stem) or d.get("title") or path.stem[:8]),
                        "end": d.get("end") or "", "files": files})
    return sorted(out, key=lambda s: s["end"], reverse=True)


def plan(repo: Path, chats: list[dict], running: set[str], *, now: float | None = None, quiet: int = QUIET) -> dict:
    """未コミットのファイルを、最後に直した会話ごとにまとめる。"""
    repo = repo.resolve()
    now = time.time() if now is None else now
    status = chat_development._status(repo)
    groups: dict[str, dict] = {}
    busy, unknown = [], []
    for rel, code in sorted(status.items()):
        target = str(repo / rel)
        owners = [c for c in chats if target in c["files"]]
        path = repo / rel
        try:
            recent = path.exists() and now - path.lstat().st_mtime < quiet
        except OSError:
            recent = False
        row = {"path": rel, "code": code.strip() or code, "also": [c["title"] for c in owners[1:3]]}
        if recent or any(c["id"] in running for c in owners):
            busy.append(row)
        elif not owners:
            unknown.append(row)
        else:
            owner = owners[0]
            groups.setdefault(owner["id"], {"id": owner["id"], "title": owner["title"], "end": owner["end"], "files": []})["files"].append(row)
    return {"groups": sorted(groups.values(), key=lambda g: g["end"]), "unknown": unknown, "busy": busy}


def commit(repo: Path, files: list[str], chat_id: str = "") -> str:
    """Commit the current contents of `files` as one commit, leaving other files and staged changes alone.

    The message carries only the chat ID: chat titles may hold personal details and the repository is public.
    """
    git = chat_development._git
    _check(repo)
    git(repo, "add", "-A", "--", *files)
    git(repo, "commit", "--only", "-m", f"DayShirube: Save leftover changes from chat {chat_id[:8]}" if chat_id else "DayShirube: Save leftover changes without a chat record", "--", *files)
    return git(repo, "rev-parse", "--short", "HEAD").stdout.strip()


def _check(repo: Path) -> None:
    git_dir = Path(chat_development._git(repo, "rev-parse", "--absolute-git-dir").stdout.strip())
    chat_development._check_git_operation(git_dir)


def _print(result: dict) -> None:
    for g in result["groups"]:
        print(f"■ {g['title']}（{len(g['files'])}件）")
        for f in g["files"]:
            also = f"  ※ほかに {'・'.join(f['also'])} も編集" if f["also"] else ""
            print(f"  {f['code']:2} {f['path']}{also}")
    if result["unknown"]:
        print(f"■ {UNKNOWN}（{len(result['unknown'])}件。--include-unknown でまとめてコミット）")
        for f in result["unknown"]:
            print(f"  {f['code']:2} {f['path']}")
    if result["busy"]:
        print(f"■ 作業中のため残す（{len(result['busy'])}件。稼働中の会話が編集中か、{QUIET // 60}分以内に書き換わった）")
        for f in result["busy"]:
            print(f"  {f['code']:2} {f['path']}")
    if not any(result.values()):
        print("未コミットの変更はありません")


def cli(repo: Path, chats_fn, running_fn, argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="tasks.py dev-backlog", description="本体に溜まった未コミットの変更を、会話ごとにまとめる")
    parser.add_argument("--commit", action="store_true", help="会話ごとにコミットする（作業中のファイルは残す）")
    parser.add_argument("--only", nargs="+", metavar="会話ID", help="コミットする会話を絞る（ID の先頭だけでも可）")
    parser.add_argument("--include-unknown", action="store_true", help="会話の記録が無い変更も1つにまとめてコミットする")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    result = plan(repo, chats_fn(), running_fn())
    if not args.commit:
        print(json.dumps(result, ensure_ascii=False, indent=2)) if args.json else _print(result)
        return 0
    chosen = [g for g in result["groups"] if not args.only or any(g["id"].startswith(x) for x in args.only)]
    if args.include_unknown and result["unknown"]:
        chosen.append({"id": "", "title": UNKNOWN, "files": result["unknown"]})
    done = []
    for g in chosen:   # 古い会話から順に積む
        try:
            sha = commit(repo, [f["path"] for f in g["files"]], g["id"])
        except ValueError as exc:
            print(f"✗ {g['title']}: {exc}")
            return 1
        done.append({"commit": sha, "title": g["title"], "files": len(g["files"])})
        print(f"✓ {sha} {g['title']}（{len(g['files'])}件）")
    if not done:
        print("コミットする変更はありません")
    if result["busy"]:
        print(f"作業中のため {len(result['busy'])}件を残しました")
    return 0
