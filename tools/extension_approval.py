"""The person approves the code of a customization (extensions/<id>/) before it runs, and again whenever it changes.

Extensions run with the same rights as the app, and an AI chat can write to the workspace. Without this, code written
by a sandboxed chat would run outside its sandbox the next time a screen opens.
The record is kept outside the workspace (~/.config/bridge/), where chats cannot write without asking, one per workspace
and per PC. It is only written by approve(), which the app calls for a click on this PC. No command does it.
The approved text is kept beside it, so the next review can show what changed.
Looks alone (CSS and images), data files, and tests that no other code mentions need no approval.
While working on an extension, the person can let its changes run unasked for an hour (open_until).
"""
from __future__ import annotations

import json
import os
import threading
import time
from datetime import datetime
from hashlib import sha256
from pathlib import Path

CODE = {".py", ".pyw", ".js", ".mjs", ".cjs", ".ts", ".jsx", ".tsx", ".html", ".htm", ".svg", ".wasm", ".java", ".jar", ".swift", ".sh",
        ".bash", ".zsh", ".command", ".rb", ".pl", ".php", ".ps1", ".bat", ".cmd", ".vbs", ".exe", ".dll", ".so", ".dylib",
        ".applescript", ".scpt"}
SKIP_DIRS = {"__pycache__", ".git"}
MAX_SHOWN = 200_000   # characters of one file on the review screen
OPEN_SECONDS = 60 * 60
_LOCK = threading.Lock()


def record_file(ws: Path) -> Path:
    key = sha256(str(Path(ws).resolve()).encode("utf-8")).hexdigest()[:16]
    return Path.home() / ".config" / "bridge" / "approved-extensions" / f"{key}.json"


def _kept(ws: Path, sha: str) -> Path:
    """Where the text of an approved file is kept, named by its hash."""
    return record_file(ws).with_suffix("") / sha


def _keep(ws: Path, folder: Path, files: dict[str, str]) -> None:
    """Keep the approved text for the next comparison. Without it the review shows the whole file, so failing is fine."""
    for rel, sha in files.items():
        target = _kept(ws, sha)
        try:
            if target.exists() or (folder / rel).stat().st_size > MAX_SHOWN * 4:
                continue
            raw = (folder / rel).read_bytes()
            if sha256(raw).hexdigest() != sha:
                continue
            target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            tmp = target.with_suffix(f".{threading.get_ident()}.tmp")
            tmp.touch(mode=0o600)
            tmp.write_bytes(raw)
            tmp.replace(target)
        except OSError:
            continue


def _before(ws: Path, sha: str) -> str | None:
    """The approved text, or None when it was not kept, was altered, or is not text that fits the review screen."""
    try:
        raw = _kept(ws, sha).read_bytes()
    except OSError:
        return None
    if sha256(raw).hexdigest() != sha or b"\0" in raw:
        return None
    text = raw.decode("utf-8", errors="replace")
    return text if len(text) <= MAX_SHOWN else None


def code_files(folder: Path, declared=()) -> dict[str, str]:
    """{relative path: sha256} of everything in an extension that can run. declared: files its extension.yaml loads as scripts."""
    out = {}
    for root, dirs, names in os.walk(folder):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for name in [*dirs, *names]:
            if (Path(root) / name).is_symlink():   # what it points to could change without being noticed
                raise ValueError("シンボリックリンクは使えません（実ファイルを置いてください）")
        for name in names:
            path = Path(root) / name
            rel = path.relative_to(folder).as_posix()
            runs = path.suffix.lower() in CODE or rel in declared or (os.name != "nt" and path.stat().st_mode & 0o111)
            if runs and path.is_file():
                out[rel] = sha256(path.read_bytes()).hexdigest()
    # A test is left out only while nothing that runs names it, so approved code cannot be made to load it.
    tests = [rel for rel in out if rel not in declared and Path(rel).name.startswith("test_") and rel.endswith(".py")]
    texts = [(folder / rel).read_bytes() for rel in out if rel not in tests] if tests else []
    for rel in tests:
        if not any(Path(rel).stem.encode("utf-8") in text for text in texts):
            del out[rel]
    return dict(sorted(out.items()))


def digest(files: dict[str, str]) -> str:
    return sha256(json.dumps(files, sort_keys=True).encode("utf-8")).hexdigest() if files else ""


def _read(ws: Path) -> dict:
    try:
        data = json.loads(record_file(ws).read_text(encoding="utf-8"))
        return data["approved"] if isinstance(data.get("approved"), dict) else {}
    except (OSError, ValueError, AttributeError, KeyError):
        return {}   # unreadable: ask again


def _open_until(row: dict) -> float:
    """When the hour the person gave this extension ends, or 0. A time further away than an hour is not one we wrote."""
    until, now = row.get("open_until"), time.time()
    return until if isinstance(until, (int, float)) and now < until <= now + OPEN_SECONDS else 0


def status(ws: Path, items: list[dict]) -> None:
    """Add `pending` (the code waits for approval), `digest`, `known` (an earlier version was approved) and
    `open_until` (changes run unasked until then) to each extension."""
    approved = _read(ws)
    for x in items:
        old = approved.get(x["id"]) or {}
        x.update(pending=False, digest="", known=bool(old), open_until=_open_until(old))
        try:
            files = code_files(Path(x["path"]), x["scripts"])
        except (OSError, ValueError) as ex:
            x["error"] = x["error"] or str(ex)
            x["pending"] = True
            continue
        x["digest"] = digest(files)
        x["pending"] = bool(files) and old.get("digest") != x["digest"] and not x["open_until"]
        if files and old.get("digest") == x["digest"]:   # approved before the text was kept
            _keep(ws, Path(x["path"]), files)


def review(ws: Path, items: list[dict]) -> list[dict]:
    """The waiting extensions with the text of their code, for the person to read."""
    approved, out = _read(ws), []
    for x in items:
        if not x["pending"] or not x["enabled"] or x["error"]:
            continue
        before = (approved.get(x["id"]) or {}).get("files") or {}
        files = code_files(Path(x["path"]), x["scripts"])
        shown = []
        for rel, sha in files.items():
            raw = (Path(x["path"]) / rel).read_bytes()
            text = None if b"\0" in raw else raw.decode("utf-8", errors="replace")
            state, cut = "new" if rel not in before else "same" if before[rel] == sha else "changed", bool(text) and len(text) > MAX_SHOWN
            shown.append({"name": rel, "state": state, "text": text and text[:MAX_SHOWN], "cut": cut,
                          "before": _before(ws, before[rel]) if state == "changed" and text is not None and not cut else None})
        out.append({"id": x["id"], "name": x["name"], "known": x["known"], "digest": digest(files), "files": shown,
                    "removed": sorted(set(before) - set(files))})
    return out


def _write(ws: Path, approved: dict) -> None:
    target = record_file(ws)
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    tmp = target.with_suffix(".tmp")
    tmp.write_text(json.dumps({"workspace": str(Path(ws).resolve()), "approved": approved}, ensure_ascii=False, indent=1) + "\n",
                   encoding="utf-8")
    tmp.chmod(0o600)
    tmp.replace(target)
    used = {sha for row in approved.values() for sha in (row.get("files") or {}).values()}
    for old in target.with_suffix("").glob("*"):
        if old.name not in used:
            old.unlink(missing_ok=True)


def approve(ws: Path, items: list[dict], wanted: dict[str, str], hour=()) -> None:
    """wanted: {id: digest the person saw}. Refused when the code has changed since it was shown.
    hour: the ids whose later changes run unasked for an hour. The approved code stays the one that was shown."""
    with _LOCK:
        approved, have = _read(ws), {x["id"]: x for x in items}
        for ext_id, seen in wanted.items():
            x = have.get(ext_id)
            files = code_files(Path(x["path"]), x["scripts"]) if x else {}
            if not files or digest(files) != seen:
                raise ValueError("コードが変わりました。もう一度、中身を確かめてください")
            approved[ext_id] = {"digest": seen, "files": files, "at": datetime.now().isoformat(timespec="seconds"),
                                **({"open_until": time.time() + OPEN_SECONDS} if ext_id in hour else {})}
        approved = {k: v for k, v in approved.items() if k in have}
        _write(ws, approved)
        for ext_id in wanted:
            _keep(ws, Path(have[ext_id]["path"]), approved[ext_id]["files"])


def close(ws: Path, ext_id: str) -> None:
    """End the hour now. Code that changed since the approval waits again."""
    with _LOCK:
        approved = _read(ws)
        if (approved.get(ext_id) or {}).pop("open_until", None):
            _write(ws, approved)
