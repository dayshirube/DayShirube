"""What the chat AI is looking at, for the "AI's screen" tab beside the chat (app/js/features/chat-watch.js).

Two sources:
- Pictures that a tool returned (an app window, a browser page). describe() adds which app it was and what the AI said
  it was doing; the pictures themselves are stored by chat_media.py.
- The hidden browser of a browser test. The test process writes its latest frame to the folder named by ENV
  (tests/browser-watch.cjs); frames() lists them and frame_image() reads one. The folder lives as long as the reply.

Frames stay on this PC: tools/remote.py does not forward /api/chat-watch.
"""
from __future__ import annotations

import json
import re
import shutil
import time
from pathlib import Path

ENV = "DAYSHIRUBE_TEST_WATCH_DIR"   # verify.py hands DAYSHIRUBE_TEST_* on to the tests
FOLDER = "chat-watch"
LIMIT = 8                # frames listed at once
BEAT_SECONDS = 12        # a test process that has not written for this long has ended
STALE_SECONDS = 86400    # folders left behind by a server that was stopped
MAX_IMAGE_BYTES = 3 * 1024 * 1024
_ID = re.compile(r"[\w-]{1,60}")
_APP_CALL = re.compile(r"""(?:(\w+)\s*=\s*)?(?:await\s+)?cua\.getApp\(\s*(["'`])(.+?)\2""")


# ---- what a tool was looking at ----
def _short(value, limit: int) -> str:
    from secrets_vault import redact
    return redact(" ".join(value.split()))[:limit] if isinstance(value, str) else ""


def _app_name(raw: str) -> str:
    """"/Applications/Tart.app" and "com.github.cirruslabs.tart" → "Tart"."""
    name = raw.rstrip("/").rsplit("/", 1)[-1]
    if name.endswith(".app"):
        name = name[:-4]
    elif "/" not in raw and re.fullmatch(r"[\w-]+(\.[\w-]+){2,}", name):
        name = name.rsplit(".", 1)[-1]
    name = _short(name, 40)
    return name[:1].upper() + name[1:]


def describe_app_call(arguments, apps: dict) -> dict:
    """The app and the step of an app-control call (cua_repl.js). apps keeps the script's variables during one reply."""
    if isinstance(arguments, str):
        try:
            arguments = json.loads(arguments)
        except ValueError:
            return {}
    if not isinstance(arguments, dict):
        return {}
    code = arguments.get("code") if isinstance(arguments.get("code"), str) else ""
    app = ""
    for variable, _, raw in _APP_CALL.findall(code):
        app = _app_name(raw)
        if variable:
            apps[variable] = app
    if not app:   # tartGuest.getScreenshot(): the variable was set by an earlier call
        app = next((name for variable, name in reversed(apps.items()) if re.search(rf"\b{re.escape(variable)}\.", code)), "")
    return {key: value for key, value in (("app", app), ("doing", _short(arguments.get("title"), 120))) if value}


def describe_tool(name, inp) -> dict:
    """The same for a Claude tool that returned a picture."""
    inp = inp if isinstance(inp, dict) else {}
    if name == "Read":
        path = inp.get("file_path")
        return {"file": _short(Path(path).name, 80)} if isinstance(path, str) and path else {}
    match = re.fullmatch(r"mcp__(.+?)__(.+)", name if isinstance(name, str) else "")
    if not match:
        return {}
    server = match[1]
    app = "Chrome" if "chrome" in server.lower() else _short(re.sub(r"[_-]+", " ", server), 40)
    doing = _short(inp.get("title") or inp.get("description"), 120)
    return {key: value for key, value in (("app", app), ("doing", doing)) if value}


# ---- the hidden browsers of tests ----
def folder(gen: Path, job: str) -> Path:
    if not _ID.fullmatch(job or ""):
        raise FileNotFoundError("Unknown job")
    return gen / FOLDER / job


def prepare(gen: Path, job: str) -> dict:
    """The environment for the AI process. The folder itself is made by the first test that has something to show."""
    now = time.time()
    try:
        for old in (gen / FOLDER).iterdir():
            if now - old.stat().st_mtime > STALE_SECONDS:
                shutil.rmtree(old, ignore_errors=True)
    except OSError:
        pass
    return {ENV: str(folder(gen, job))}


def discard(gen: Path, job: str) -> None:
    shutil.rmtree(folder(gen, job), ignore_errors=True)


def _number(value) -> int:
    return int(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and 0 <= value < 1e15 else 0


def frames(gen: Path, job: str) -> list[dict]:
    """Newest first, running browsers before ended ones."""
    now, out = time.time() * 1000, []
    try:
        notes = [p for p in folder(gen, job).glob("*.json") if _ID.fullmatch(p.stem) and not p.is_symlink()]
    except OSError:
        return []
    for note in notes:
        try:
            row = json.loads(note.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not isinstance(row, dict) or not note.with_suffix(".jpg").is_file():
            continue
        out.append({"id": note.stem, "name": _short(row.get("name"), 80), "page": _short(row.get("page"), 120),
                    "at": _number(row.get("at")),
                    "open": bool(row.get("open")) and now - _number(row.get("beat")) < BEAT_SECONDS * 1000})
    return sorted(out, key=lambda x: (x["open"], x["at"]), reverse=True)[:LIMIT]


def frame_image(gen: Path, job: str, frame: str) -> bytes:
    if not _ID.fullmatch(frame or ""):
        raise FileNotFoundError("Unknown frame")
    path = folder(gen, job) / f"{frame}.jpg"
    if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_IMAGE_BYTES:
        raise FileNotFoundError("Unknown frame")
    body = path.read_bytes()
    if not body.startswith(b"\xff\xd8\xff"):
        raise FileNotFoundError("Unknown frame")
    return body
