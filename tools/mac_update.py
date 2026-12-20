"""Mac 配布版の更新。GitHub Releases の公証済み DMG を、確認を受けてから適用する。"""
from __future__ import annotations

import ctypes
import json
import logging
import os
import platform
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from urllib.request import Request, urlopen

REPO = "dayshirube/DayShirube"
BUNDLE_ID = "com.dayshirube.app"
APP_NAME = "DayShirube.app"
VERSION_TAG = re.compile(r"v?((?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*))", re.ASCII)
MAX_DMG = 512 * 1024 * 1024
MAX_NOTES = 20_000   # characters of the GitHub release text shown before updating
INTERVAL = 6 * 60 * 60
STAGE_PREFIX = ".dayshirube-update-"
CLEANUP_ENV = "DAYSHIRUBE_UPDATE_CLEANUP"
ACTIVE = ("downloading", "verifying", "waiting", "installing")
LOG = logging.getLogger(__name__)


@dataclass(frozen=True)
class Release:
    tag: str
    version: str
    size: int
    notes: str = ""

    @property
    def url(self) -> str:
        return f"https://github.com/{REPO}/releases/download/{self.tag}/DayShirube-{self.version}.dmg"


def version_tuple(value: str) -> tuple[int, ...]:
    return tuple(map(int, value.split(".")))


def release_from_payload(payload: dict, current: str) -> Release | None:
    tag = payload.get("tag_name")
    match = VERSION_TAG.fullmatch(tag) if isinstance(tag, str) and len(tag) <= 40 else None
    if not match or payload.get("draft") or payload.get("prerelease"):
        return None
    version = match[1]
    if version_tuple(version) <= version_tuple(current):
        return None
    for asset in payload.get("assets", []):
        if asset.get("name") != f"DayShirube-{version}.dmg" or asset.get("state") != "uploaded":
            continue
        size = asset.get("size")
        if type(size) is int and 0 < size <= MAX_DMG:
            notes = payload.get("body")
            return Release(tag, version, size, notes[:MAX_NOTES] if isinstance(notes, str) else "")
    return None


def latest_release(current: str) -> Release | None:
    req = Request(f"https://api.github.com/repos/{REPO}/releases/latest",
                  headers={"Accept": "application/vnd.github+json", "User-Agent": "DayShirube"})
    with urlopen(req, timeout=15) as response:
        return release_from_payload(json.loads(response.read(4 * 1024 * 1024)), current)


def run(*args, timeout=120):
    return subprocess.run(args, check=True, capture_output=True, timeout=timeout)


def bundle_version(app: Path) -> str:
    with (app / "Contents/Info.plist").open("rb") as info_file:
        info = plistlib.load(info_file)
    version = info.get("CFBundleShortVersionString")
    if info.get("CFBundleIdentifier") != BUNDLE_ID or not isinstance(version, str):
        raise ValueError("Unexpected Mac application identity")
    match = VERSION_TAG.fullmatch(version)
    if not match or match[1] != version:
        raise ValueError("Unexpected Mac application version")
    return version


def signing_requirement(app: Path) -> str:
    details = run("/usr/bin/codesign", "--display", "--verbose=4", app).stderr.decode(errors="replace")
    team = re.search(r"^TeamIdentifier=([A-Z0-9]{10})$", details, re.MULTILINE)
    if not team:
        raise ValueError("A Developer ID signature is required")
    return ("anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists "
            "and certificate leaf[field.1.2.840.113635.100.6.1.13] exists "
            f'and certificate leaf[subject.OU] = "{team[1]}"')


def verify_app(app: Path, requirement: str, *, assess: bool = False) -> None:
    required = f'{requirement} and identifier "{BUNDLE_ID}"'
    if assess:
        required += " and notarized"
    run("/usr/bin/codesign", "--verify", "--deep", "--strict", f"-R={required}", app)
    if assess:
        run("/usr/sbin/spctl", "--assess", "--type", "execute", app)


def stage_app(release: Release, requirement: str, staging: Path, report_download) -> Path:
    app = staging / APP_NAME
    with tempfile.TemporaryDirectory() as tmp:
        dmg = Path(tmp) / "update.dmg"
        report_download(dmg)
        run("/usr/bin/curl", "--fail", "--silent", "--show-error", "--location",
            "--proto", "=https", "--proto-redir", "=https", "--max-time", "300",
            "--max-filesize", str(release.size), "--output", dmg, release.url, timeout=310)
        if dmg.stat().st_size != release.size:
            raise ValueError("Incomplete update download")
        report_download(None)
        run("/usr/bin/codesign", "--verify", "--strict", f"-R={requirement}", dmg)
        mount = Path(tmp) / "mount"
        mount.mkdir()
        run("/usr/bin/hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", mount, dmg)
        try:
            source = mount / APP_NAME
            if source.is_symlink() or not source.is_dir():
                raise ValueError("The disk image does not contain DayShirube.app")
            run("/usr/bin/ditto", source, app)
        finally:
            run("/usr/bin/hdiutil", "detach", mount)
    verify_app(app, requirement, assess=True)
    if bundle_version(app) != release.version:
        raise ValueError("The installed app version does not match the release")
    return app


def swap_paths(left: Path, right: Path) -> None:
    """macOS の RENAME_SWAP。既存の本体のパスを空けずに入れ替える。"""
    rename = ctypes.CDLL(None, use_errno=True).renameatx_np
    rename.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    rename.restype = ctypes.c_int
    at_fdcwd, rename_swap = -2, 2
    if rename(at_fdcwd, os.fsencode(left), at_fdcwd, os.fsencode(right), rename_swap) != 0:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))


class RecoveryRequired(RuntimeError):
    """両方のディレクトリを残し、手元の旧版から復旧できるようにする。"""


def restore_path(installed: Path, previous: Path) -> None:
    try:
        swap_paths(installed, previous)
    except OSError as error:
        raise RecoveryRequired(f"Could not restore {installed}. Previous files: {previous}") from error


def switch_and_restart(app: Path, new_app: Path, core: Path, new_core: Path, python: Path) -> None:
    """2つの入れ替えの間に失敗した場合は、呼び出し元のサーバーが動き続けられるよう戻す。"""
    swap_paths(app, new_app)
    try:
        swap_paths(core, new_core)
        try:
            cleanup = json.dumps([str(new_app.parent), str(new_core.parent)])
            os.execve(python, [str(python), *sys.argv], {**os.environ, CLEANUP_ENV: cleanup})
        except Exception:
            restore_path(core, new_core)
            raise
    except Exception:
        restore_path(app, new_app)
        raise


@contextmanager
def staging_dir(parent: Path):
    path = Path(tempfile.mkdtemp(dir=parent, prefix=STAGE_PREFIX))
    try:
        yield path
    except RecoveryRequired:
        raise
    except BaseException:
        shutil.rmtree(path, ignore_errors=True)
        raise
    else:
        shutil.rmtree(path, ignore_errors=True)


def cleanup_previous(app: Path, core: Path) -> None:
    raw = os.environ.pop(CLEANUP_ENV, "")
    if not raw:
        return
    try:
        paths = [Path(path) for path in json.loads(raw)]
    except (ValueError, TypeError):
        LOG.warning("Invalid DayShirube update cleanup list")
        return
    if len(paths) != 2:
        return
    for stage, installed in zip(paths, (app, core), strict=True):
        if stage.parent == installed.parent and stage.name.startswith(STAGE_PREFIX) and not stage.is_symlink():
            shutil.rmtree(stage, ignore_errors=True)


class Updater:
    def __init__(self, app: Path, core: Path, current: str, busy, chat_lock):
        self.app, self.core, self.current = app, core, current
        self.busy, self.chat_lock = busy, chat_lock
        self.lock = threading.Lock()
        self.release: Release | None = None
        self.download_path: Path | None = None
        self.phase = "idle"
        self.error = None

    @classmethod
    def for_server(cls, core: Path, busy, chat_lock):
        if sys.platform != "darwin":
            return None
        from first_run import APP_CORE

        if core != APP_CORE or (core / ".git").exists():
            return None
        app = next((parent for parent in Path(sys.executable).parents if parent.name == APP_NAME), None)
        if app is None or not app.is_dir():
            return None
        app = app.resolve()
        try:
            core_version = (core / "VERSION").read_text().strip()
            if not VERSION_TAG.fullmatch(core_version) or core_version.startswith("v"):
                return None
            current = max(bundle_version(app), core_version, key=version_tuple)
        except (OSError, ValueError, plistlib.InvalidFileException):
            return None
        return cls(app, core, current, busy, chat_lock)

    def _state(self) -> dict:
        progress = None
        if self.phase == "downloading" and self.release:
            received = 0
            if self.download_path:
                try:
                    received = self.download_path.stat().st_size
                except FileNotFoundError:  # curl が書き始める前
                    pass
            progress = min(100, received * 100 // self.release.size)
        return {"current": self.current, "version": self.release.version if self.release else None,
                "phase": self.phase, "error": self.error, "progress": progress,
                "notes": self.release.notes if self.release else ""}

    def status(self) -> dict:
        with self.lock:
            return self._state()

    def check(self) -> dict:
        with self.lock:
            if self.phase not in (*ACTIVE, "checking"):
                self.phase, self.error = "checking", None
                threading.Thread(target=self._check, daemon=True).start()
            return self._state()

    def _check(self) -> None:
        try:
            release = latest_release(self.current)
        except Exception:
            LOG.exception("DayShirube update check failed")
            with self.lock:
                self.release = None
                self.phase, self.error = "error", "check"
            return
        with self.lock:
            self.release = release
            self.phase = "available" if release else "current"

    def poll(self) -> None:
        while True:
            self.check()
            time.sleep(INTERVAL)

    def apply(self, version: str) -> dict:
        with self.lock:
            if self.phase in (*ACTIVE, "checking"):
                return self._state()
            retry = self.phase == "error" and self.error == "install"
            if (self.phase != "available" and not retry) or self.release is None or self.release.version != version:
                raise ValueError("Update version is no longer available")
            self.phase, self.error, self.download_path = "downloading", None, None
            threading.Thread(target=self._apply, args=(self.release,), daemon=True).start()
            return self._state()

    def _apply(self, update: Release) -> None:
        try:
            self._install(update)
        except Exception:
            LOG.exception("DayShirube update installation failed")
            with self.lock:
                self.phase, self.error, self.download_path = "error", "install", None

    def _report_download(self, path: Path | None) -> None:
        with self.lock:
            self.download_path = path
            self.phase = "downloading" if path else "verifying"

    def _install(self, update: Release) -> None:
        import fcntl

        with (self.core.parent / ".dayshirube-update.lock").open("a") as install_lock:
            fcntl.flock(install_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self._stage_and_switch(update)

    def _stage_and_switch(self, update: Release) -> None:
        requirement = signing_requirement(self.app)
        verify_app(self.app, requirement)
        with staging_dir(self.app.parent) as app_tmp, staging_dir(self.core.parent) as core_tmp:
            new_app = stage_app(update, requirement, app_tmp, self._report_download)
            resources = Path("Contents/Resources")
            python_rel = resources / f"python-{platform.machine()}" / "bin/python3"
            new_core = core_tmp / "bridge"
            shutil.copytree(new_app / resources / "bridge", new_core, symlinks=True)
            if (new_core / "VERSION").read_text().strip() != update.version:
                raise ValueError("The bundled core version does not match the release")
            run(new_app / python_rel, new_core / "tools/tasks.py", "where", timeout=60)
            while True:
                with self.chat_lock:
                    if not self.busy():
                        with self.lock:
                            self.phase = "installing"
                        installed = max(bundle_version(self.app), (self.core / "VERSION").read_text().strip(), key=version_tuple)
                        if version_tuple(installed) >= version_tuple(update.version):
                            raise ValueError("The installed app changed during the update")
                        switch_and_restart(self.app, new_app, self.core, new_core, self.app / python_rel)
                        return
                with self.lock:
                    self.phase = "waiting"
                time.sleep(2)
