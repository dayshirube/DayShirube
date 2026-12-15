"""Where this install came from, recorded once per workspace in .bridge/install.json.

  app     the desktop app (Mac DayShirube.app, or the Windows bundle that runs Windows Python)
  github  the source (a git clone or the source ZIP), started with python3 tools/tasks.py serve

The first value is kept: it tells where the person first came from, even if they switch later.
It stays on this PC and is never sent anywhere. Getting started uses it to order its suggestions
(the app suggests DayShirube AI first; the source suggests the person's own AI first).
"""
from __future__ import annotations

import json
import sys
from datetime import date
from pathlib import Path

CHANNELS = ("app", "github")


def detect(executable: str | None = None, platform: str | None = None) -> str:
    exe = executable or sys.executable
    plat = platform or sys.platform
    if ".app/Contents/" in exe or plat == "win32":   # Windows runs only the bundled app (WSL is Linux)
        return "app"
    return "github"


def _file(ws: Path) -> Path:
    return Path(ws) / ".bridge" / "install.json"


def get(ws: Path) -> dict:
    """{"channel", "first_seen"}. Records the current one the first time; a broken file is recorded again."""
    path = _file(ws)
    try:
        rec = json.loads(path.read_text(encoding="utf-8"))
        if rec.get("channel") in CHANNELS:
            return {"channel": rec["channel"], "first_seen": str(rec.get("first_seen") or "")}
    except (OSError, ValueError, AttributeError):
        pass
    rec = {"channel": detect(), "first_seen": date.today().isoformat()}
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(rec) + "\n", encoding="utf-8")
    except OSError:   # read-only workspace: still answer with what we see now
        pass
    return rec
