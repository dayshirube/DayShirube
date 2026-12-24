"""Update the released Mac app from the notarized DMG on GitHub Releases, after the person agrees, and go back to the version before.

The app replaced by an update is kept in <core's folder>/previous/ (one version). Settings offers it while the app runs. When the
new version does not start, the app's own error window uses the commands below, so they need nothing but this file:
  python3 mac_update.py previous <DayShirube.app>   print the version to go back to
  python3 mac_update.py restore <DayShirube.app>    put it back (the app is not running its server)
"""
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
SECURITY_MARK = re.compile(r"<!-- dayshirube-security: ([0-9.]{5,40}) -->")   # written by release_articles.github_text
INTERVAL = 6 * 60 * 60
STAGE_PREFIX = ".dayshirube-update-"
PYTHON = Path("Contents/Resources") / f"python-{platform.machine()}" / "bin/python3"
CLEANUP_ENV = "DAYSHIRUBE_UPDATE_CLEANUP"
PREVIOUS = "previous"          # folder beside the core with the app before the last update
SKIPPED = "skipped-update"     # file beside the core: the version the person went back from, not suggested again
ACTIVE = ("downloading", "verifying", "waiting", "installing")
LOG = logging.getLogger(__name__)


@dataclass(frozen=True)
class Release:
    tag: str
    version: str
    size: int
    notes: str = ""
    security: bool = False   # a version newer than the running one fixed a security problem

    @property
    def url(self) -> str:
        return f"https://github.com/{REPO}/releases/download/{self.tag}/DayShirube-{self.version}.dmg"


def version_tuple(value: str) -> tuple[int, ...]:
    return tuple(map(int, value.split(".")))


def fixes_security(notes: str, current: str) -> bool:
    """The release text names the newest version with a security fix, so someone who skipped that version is told too."""
    mark = SECURITY_MARK.search(notes)
    version = VERSION_TAG.fullmatch(mark[1]) if mark else None
    return bool(version) and version_tuple(version[1]) > version_tuple(current)


def release_from_payload(payload: dict, current: str, file: str | None = "DayShirube-{version}.dmg") -> Release | None:
    """A stable release newer than current that has the file (None: any release, for a git checkout)."""
    tag = payload.get("tag_name")
    match = VERSION_TAG.fullmatch(tag) if isinstance(tag, str) and len(tag) <= 40 else None
    if not match or payload.get("draft") or payload.get("prerelease"):
        return None
    version = match[1]
    if version_tuple(version) <= version_tuple(current):
        return None
    notes = payload.get("body") if isinstance(payload.get("body"), str) else ""
    shown, security = SECURITY_MARK.sub("", notes).rstrip()[:MAX_NOTES], fixes_security(notes, current)
    if file is None:
        return Release(tag, version, 0, shown, security)
    for asset in payload.get("assets", []):
        if asset.get("name") != file.format(version=version) or asset.get("state") != "uploaded":
            continue
        size = asset.get("size")
        if type(size) is int and 0 < size <= MAX_DMG:
            return Release(tag, version, size, shown, security)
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
    if paths[0].parent == app.parent and paths[0].name.startswith(STAGE_PREFIX) and not paths[0].is_symlink():
        try:
            keep_previous(paths[0] / APP_NAME, app, core)
        except Exception:
            LOG.exception("Could not keep the previous DayShirube version")
    for stage, installed in zip(paths, (app, core), strict=True):
        if stage.parent == installed.parent and stage.name.startswith(STAGE_PREFIX) and not stage.is_symlink():
            shutil.rmtree(stage, ignore_errors=True)


def keep_previous(old: Path, app: Path, core: Path) -> None:
    """Keep the app an update replaced. After going back, the newer one is not kept."""
    kept = core.parent / PREVIOUS
    if version_tuple(bundle_version(old)) >= version_tuple(bundle_version(app)):
        shutil.rmtree(kept, ignore_errors=True)
        return
    incoming = core.parent / f"{PREVIOUS}.new"
    shutil.rmtree(incoming, ignore_errors=True)
    incoming.mkdir()
    try:
        try:
            os.rename(old, incoming / APP_NAME)
        except OSError:   # another volume
            run("/usr/bin/ditto", old, incoming / APP_NAME)
        shutil.rmtree(kept, ignore_errors=True)
        incoming.rename(kept)
    finally:
        shutil.rmtree(incoming, ignore_errors=True)


def previous_app(app: Path, core: Path) -> tuple[Path, str] | None:
    """The kept app older than the installed one. An update that never started leaves it in its staging folder."""
    installed, found = version_tuple(bundle_version(app)), []
    for candidate in (core.parent / PREVIOUS / APP_NAME, *app.parent.glob(f"{STAGE_PREFIX}*/{APP_NAME}")):
        try:
            if candidate.is_symlink() or candidate.parent.is_symlink():
                continue
            version = bundle_version(candidate)
        except (OSError, ValueError, plistlib.InvalidFileException):
            continue
        if version_tuple(version) < installed:
            found.append((candidate, version))
    return max(found, key=lambda x: version_tuple(x[1]), default=None)


def stage_previous(app: Path, previous: Path, version: str, staging: Path) -> Path:
    """Copy the kept app next to the installed one, and trust it only with the same signature checks as a download."""
    requirement = signing_requirement(app)
    verify_app(app, requirement)
    new_app = staging / APP_NAME
    run("/usr/bin/ditto", previous, new_app, timeout=300)
    verify_app(new_app, requirement, assess=True)
    if bundle_version(new_app) != version:
        raise ValueError("The previous app changed while it was being restored")
    return new_app


def stage_core(new_app: Path, version: str, staging: Path) -> Path:
    resources, new_core = new_app / "Contents/Resources", staging / "bridge"
    shutil.copytree(resources / "bridge", new_core, symlinks=True)
    if (new_core / "VERSION").read_text().strip() != version:
        raise ValueError("The bundled core version does not match the release")
    run(new_app / PYTHON, new_core / "tools/tasks.py", "where", timeout=60)
    return new_core


def skipped_version(core: Path) -> str:
    try:
        return (core.parent / SKIPPED).read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def skip_version(core: Path, version: str) -> None:
    (core.parent / SKIPPED).write_text(version + "\n", encoding="utf-8")


@contextmanager
def install_lock(core: Path):
    import fcntl

    with (core.parent / ".dayshirube-update.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def restore_stopped(app: Path, core: Path) -> str:
    """Go back while no server runs (the new version did not start). The caller opens the app again."""
    with install_lock(core):
        found = previous_app(app, core)
        if not found:
            raise ValueError("No previous version is kept")
        previous, version = found
        left = bundle_version(app)
        with staging_dir(app.parent) as app_tmp, staging_dir(core.parent) as core_tmp:
            new_app = stage_previous(app, previous, version, app_tmp)
            new_core = stage_core(new_app, version, core_tmp)
            swap_paths(app, new_app)
            try:
                if core.exists():
                    swap_paths(core, new_core)
                else:
                    new_core.rename(core)
            except Exception:
                restore_path(app, new_app)
                raise
        skip_version(core, left)
        shutil.rmtree(core.parent / PREVIOUS, ignore_errors=True)
        if previous.parent.name.startswith(STAGE_PREFIX):
            shutil.rmtree(previous.parent, ignore_errors=True)
        return version


class Updater:
    def __init__(self, app: Path, core: Path, current: str, busy, chat_lock):
        self.app, self.core, self.current = app, core, current
        self.busy, self.chat_lock = busy, chat_lock
        self.lock = threading.Lock()
        self.release: Release | None = None
        self.download_path: Path | None = None
        self.phase = "idle"
        self.error = None
        self.previous = None    # the version kept to go back to
        self.restoring = None   # the version being put back, instead of release
        self.before_switch = None   # called just before the core is replaced (serve keeps a copy of edited core files)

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

    def find_previous(self) -> None:
        """Look once after start (and after cleanup_previous): the kept version only changes with an update."""
        try:
            found = previous_app(self.app, self.core)
        except Exception:
            LOG.exception("Could not look for the previous DayShirube version")
            found = None
        with self.lock:
            self.previous = found[1] if found else None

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
        return {"current": self.current, "version": self.restoring or (self.release.version if self.release else None),
                "previous": self.previous, "restoring": bool(self.restoring),
                "skipped": bool(self.release) and self.release.version == skipped_version(self.core),
                "security": bool(self.release) and self.release.security and not self.restoring,
                "phase": self.phase, "error": self.error, "progress": progress,
                "notes": self.release.notes if self.release and not self.restoring else ""}

    def status(self) -> dict:
        with self.lock:
            return self._state()

    def check(self) -> dict:
        with self.lock:
            if self.phase not in (*ACTIVE, "checking"):
                self.phase, self.error, self.restoring = "checking", None, None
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

    def poll(self, quiet=lambda: False) -> None:
        while True:
            if not quiet():
                self.check()
            time.sleep(INTERVAL)

    def apply(self, version: str) -> dict:
        with self.lock:
            if self.phase in (*ACTIVE, "checking"):
                return self._state()
            retry = self.phase == "error" and self.error == "install"
            if (self.phase != "available" and not retry) or self.release is None or self.release.version != version:
                raise ValueError("Update version is no longer available")
            self.phase, self.error, self.download_path, self.restoring = "downloading", None, None, None
            threading.Thread(target=self._apply, args=(self._stage_and_switch, self.release), daemon=True).start()
            return self._state()

    def restore(self, version: str) -> dict:
        with self.lock:
            if self.phase in ACTIVE:
                return self._state()
            if not self.previous or self.previous != version:
                raise ValueError("The previous version is no longer available")
            self.phase, self.error, self.download_path, self.restoring = "verifying", None, None, version
            threading.Thread(target=self._apply, args=(self._restore_and_switch, version), daemon=True).start()
            return self._state()

    def _apply(self, work, target) -> None:
        try:
            with install_lock(self.core):
                work(target)
        except Exception:
            LOG.exception("DayShirube update installation failed")
            with self.lock:
                self.phase, self.error, self.download_path = "error", "install", None

    def _report_download(self, path: Path | None) -> None:
        with self.lock:
            self.download_path = path
            self.phase = "downloading" if path else "verifying"

    def _stage_and_switch(self, update: Release) -> None:
        requirement = signing_requirement(self.app)
        verify_app(self.app, requirement)
        with staging_dir(self.app.parent) as app_tmp, staging_dir(self.core.parent) as core_tmp:
            new_app = stage_app(update, requirement, app_tmp, self._report_download)
            self._switch_when_idle(new_app, stage_core(new_app, update.version, core_tmp), update.version)

    def _restore_and_switch(self, version: str) -> None:
        found = previous_app(self.app, self.core)
        if not found or found[1] != version:
            raise ValueError("The previous version is no longer kept")
        with staging_dir(self.app.parent) as app_tmp, staging_dir(self.core.parent) as core_tmp:
            new_app = stage_previous(self.app, found[0], version, app_tmp)
            self._switch_when_idle(new_app, stage_core(new_app, version, core_tmp), version)

    def _switch_when_idle(self, new_app: Path, new_core: Path, version: str) -> None:
        while True:
            with self.chat_lock:
                if not self.busy():
                    with self.lock:
                        self.phase = "installing"
                    installed = max(bundle_version(self.app), (self.core / "VERSION").read_text().strip(), key=version_tuple)
                    if (version_tuple(installed) > version_tuple(version)) != bool(self.restoring) or installed == version:
                        raise ValueError("The installed app changed during the update")
                    if self.restoring:
                        skip_version(self.core, installed)
                    if self.before_switch:
                        try:
                            self.before_switch()
                        except Exception:   # must not keep the person on the old version
                            LOG.exception("Could not keep a copy of the edited core files")
                    switch_and_restart(self.app, new_app, self.core, new_core, self.app / PYTHON)
                    return
            with self.lock:
                self.phase = "waiting"
            time.sleep(2)


def main(argv: list[str]) -> int:
    from first_run import APP_CORE

    if len(argv) != 2 or argv[0] not in ("previous", "restore"):
        print(__doc__)
        return 2
    app = Path(argv[1]).resolve()
    try:
        if argv[0] == "restore":
            print(restore_stopped(app, APP_CORE))
            return 0
        found = previous_app(app, APP_CORE)
    except Exception as ex:
        detail = getattr(ex, "stderr", None)
        print(f"{ex} {detail.decode(errors='replace') if isinstance(detail, bytes) else ''}".strip(), file=sys.stderr)
        return 1
    if not found:
        return 1
    print(found[1])
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
