"""Build the background macOS app that owns DayShirube notifications."""
from __future__ import annotations

import plistlib
import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(__file__).with_name("macnotify_main.m")
APP_NAME = "DayShirube Notifications.app"
EXECUTABLE = Path("Contents/MacOS/DayShirubeNotifications")
BUNDLE_ID = "com.dayshirube.notifications"
LSREGISTER = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"


def make_icns(icon: Path) -> None:
    subprocess.run(["/usr/bin/sips", "-s", "format", "icns", "-z", "256", "256",
                    str(ROOT / "app/brand/bridge-192.png"), "--out", str(icon)],
                   check=True, capture_output=True, timeout=10)


def build(app: Path, icon: Path, *, arches: tuple[str, ...] = (), bundle_id: str = BUNDLE_ID) -> None:
    resources = app / "Contents/Resources"
    executable = app / EXECUTABLE
    resources.mkdir(parents=True)
    executable.parent.mkdir()
    shutil.copyfile(icon, resources / "DayShirube.icns")
    with (app / "Contents/Info.plist").open("wb") as stream:
        plistlib.dump({
            "CFBundleName": "DayShirube",
            "CFBundleDisplayName": "DayShirube",
            "CFBundleIdentifier": bundle_id,
            "CFBundlePackageType": "APPL",
            "CFBundleExecutable": executable.name,
            "CFBundleIconFile": "DayShirube",
            "LSMinimumSystemVersion": "12.0",
            "LSUIElement": True,
        }, stream)
    flags = [flag for arch in arches for flag in ("-arch", arch)]
    subprocess.run(
        ["xcrun", "clang", "-fobjc-arc", "-Wno-deprecated-declarations", "-mmacosx-version-min=12.0",
         "-framework", "AppKit", *flags, str(SOURCE), "-o", str(executable)],
        check=True, capture_output=True, timeout=40,
    )


def prepare(cache: Path) -> Path:
    """Create a fresh signed dev copy once per helper/brand revision."""
    import hashlib

    digest = hashlib.sha256()
    for src in (SOURCE, Path(__file__), ROOT / "app/brand/bridge-192.png"):
        digest.update(src.read_bytes())
    folder = cache / digest.hexdigest()[:16]
    app = folder / APP_NAME
    if (app / EXECUTABLE).is_file():
        retire_older(cache, folder)
        return app
    cache.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=cache) as tmp:
        stage = Path(tmp) / "build"
        stage.mkdir()
        icon = Path(tmp) / "DayShirube.icns"
        make_icns(icon)
        build(stage / APP_NAME, icon, bundle_id=BUNDLE_ID + ".dev")
        subprocess.run(["codesign", "--force", "--sign", "-", str(stage / APP_NAME)],
                       check=True, capture_output=True, timeout=10)
        try:
            stage.rename(folder)
        except OSError:
            if not (app / EXECUTABLE).is_file():
                raise
    retire_older(cache, folder)
    return app


def retire_older(cache: Path, keep: Path) -> None:
    """Unregister and delete older dev copies. They share one bundle id, so macOS may launch a stale
    copy on a notification click, and the old code does not open the page in the desktop app."""
    for old in cache.iterdir() if cache.is_dir() else ():
        if old == keep or not old.is_dir() or old.name.startswith("tmp"):
            continue
        try:
            subprocess.run([LSREGISTER, "-u", str(old / APP_NAME)], capture_output=True, timeout=10)
        except (OSError, subprocess.SubprocessError):
            pass
        shutil.rmtree(old, ignore_errors=True)
