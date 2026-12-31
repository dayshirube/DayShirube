"""Tell people about a new version where DayShirube cannot replace itself: the Windows app, the release ZIP and git.

The screen shows the same card as the Mac app (app/js/features/app-update.js), but its button opens the release page.
A git checkout is updated by its owner whenever they like, so it hears about security updates only, and the button
copies the git command instead.
status() has the keys of mac_update.Updater.status(), plus "page", "setup" (the download is an installer
to open) and "command" (git only).
The Windows window can also install a signed setup by itself (windows_desktop/WindowsUpdate.cs, its "DayShirube" menu).
"""
from __future__ import annotations

import dataclasses
import json
import logging
import shlex
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib.request import Request, urlopen

import mac_update
from core_edits import HASHES
from windows_host import STORE

LOG = logging.getLogger(__name__)
SETUP = "DayShirube-Setup.exe"
ZIP = "DayShirube-{version}.zip"
RETRY = 60 * 60   # after a failed check


def newest_release(payloads: list, current: str, asset: str | None) -> mac_update.Release | None:
    """The newest stable release that has the file for this PC. A release for another OS only is passed over.
    asset None (git): any stable release."""
    found = [r for p in payloads if isinstance(p, dict) and (r := mac_update.release_from_payload(p, current, asset))]
    return max(found, key=lambda r: mac_update.version_tuple(r.version), default=None)


def latest_release(current: str, asset: str | None) -> mac_update.Release | None:
    req = Request(f"https://api.github.com/repos/{mac_update.REPO}/releases?per_page=30",
                  headers={"Accept": "application/vnd.github+json", "User-Agent": "DayShirube"})
    with urlopen(req, timeout=15) as response:
        return newest_release(json.loads(response.read(8 * 1024 * 1024)), current, asset)


def pull_command(core: Path) -> str:
    args = ["git", "-C", str(core), "pull"]
    return subprocess.list2cmdline(args) if sys.platform == "win32" else shlex.join(args)


class Notice:
    def __init__(self, current: str, asset: str | None, command: str | None = None,
                 cache: Path | None = None):
        self.current, self.asset, self.command, self.cache = current, asset, command, cache
        self.lock = threading.Lock()
        self.release: mac_update.Release | None = None
        self.phase, self.error = "idle", None

    @classmethod
    def for_server(cls, core: Path, cache: Path | None = None):
        """None for the Mac app (mac_update), the Microsoft Store app (the Store updates it) and for a copy that is neither a release nor a git checkout."""
        from first_run import APP_CORE

        if STORE:
            return None

        git = (core / ".git").exists()
        if not git and (not (core / HASHES).is_file() or (sys.platform == "darwin" and core == APP_CORE)):
            return None
        try:
            version = (core / "VERSION").read_text(encoding="utf-8").strip()
        except OSError:
            return None
        if not mac_update.VERSION_TAG.fullmatch(version) or version.startswith("v"):
            return None
        if git:
            return cls(version, None, pull_command(core), cache)
        return cls(version, SETUP if sys.platform == "win32" else ZIP, cache=cache)

    def _state(self) -> dict:
        found = self.release
        return {"current": self.current, "version": found.version if found else None, "previous": None,
                "restoring": False, "skipped": False, "security": bool(found) and found.security,
                "phase": self.phase, "error": self.error, "progress": None, "notes": found.notes if found else "",
                "page": f"https://github.com/{mac_update.REPO}/releases/tag/{found.tag}" if found else None,
                "setup": self.asset == SETUP, "command": self.command}

    def status(self) -> dict:
        with self.lock:
            return self._state()

    def check(self) -> dict:
        with self.lock:
            if self.phase != "checking":
                self.phase, self.error = "checking", None
                threading.Thread(target=self._check, daemon=True).start()
            return self._state()

    def _check(self) -> None:
        try:
            release = latest_release(self.current, self.asset)
            if self.command and release and not release.security:
                release = None
        except Exception:
            LOG.exception("DayShirube update check failed")
            with self.lock:   # a version found earlier is still there
                self.phase, self.error = ("available", None) if self.release else ("error", "check")
            self._save(RETRY)
            return
        with self.lock:
            self.release, self.phase = release, "available" if release else "current"
        self._save(mac_update.INTERVAL)

    def _save(self, wait: int) -> None:
        if not self.cache:
            return
        found = dataclasses.asdict(self.release) if self.release else None
        try:
            self.cache.parent.mkdir(exist_ok=True)
            self.cache.write_text(json.dumps({"current": self.current, "asset": self.asset, "next": time.time() + wait,
                                              "release": found}, ensure_ascii=False), encoding="utf-8")
        except OSError:
            LOG.exception("Could not keep the result of the update check")

    def _load(self) -> float:
        """Take over the last result and return the seconds until the next check. A development server restarts after
        every change, and GitHub answers only 60 requests an hour."""
        try:
            kept = json.loads(self.cache.read_text(encoding="utf-8"))
            if (kept["current"], kept["asset"]) != (self.current, self.asset):
                return 0
            found = mac_update.Release(**kept["release"]) if kept["release"] else None
            wait = kept["next"] - time.time()
        except (AttributeError, OSError, ValueError, KeyError, TypeError):
            return 0
        if not 0 < wait <= mac_update.INTERVAL:
            return 0
        with self.lock:
            self.release, self.phase = found, "available" if found else "current"
        return wait

    def poll(self, quiet=lambda: False) -> None:
        time.sleep(self._load())
        while True:
            if not quiet():
                self.check()
            time.sleep(mac_update.INTERVAL)

    def apply(self, version: str) -> dict:
        raise ValueError("This copy is updated from the download page")

    restore = apply
