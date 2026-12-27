#!/usr/bin/env python3
"""DayShirube Dev: a separate Mac app that runs this checkout with sample data.

  python3 tools/dev_app.py create [--home <folder>] [--out <folder>]   build the app, and the sample data if there is none
  python3 tools/dev_app.py chrome | chrome-remove   manage the Passwords native host
  python3 tools/dev_app.py browse | browse-remove   manage the Browse native host
  python3 tools/dev_app.py reset [--home <folder>]                     remake the sample data with today's dates
  python3 tools/dev_app.py stop [--home <folder>]                      stop the server behind the app
  python3 tools/dev_app.py status [--home <folder>] [--out <folder>]

- The app holds no copy of the core. It starts first_run.py of this checkout, so code changes show up as usual.
- The data lives in <home>/workspace and <home>/work (default: dayshirube-dev beside this checkout), never in the everyday workspace.
- It uses port 8771 (8772 for phones), its own bundle ID and its own web storage, so it runs beside the released app.
- Sign-ins of the AI tools and their chat history are those of this user; only DayShirube's own data is separate.
- Signed ad hoc for this Mac only. Never distribute it (tools/mac_app.py makes the released app).
"""
from __future__ import annotations

import argparse
import os
import plistlib
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

CORE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(CORE / "tools"))

NAME = "DayShirube Dev"
BUNDLE_ID = "com.dayshirube.dev"
PORT, REMOTE_PORT = 8771, 8772
MARK = ".dayshirube-dev"   # only a folder with this file is ever replaced by reset
DEFAULT_HOME = CORE.parent / "dayshirube-dev"
DEFAULT_OUT = Path.home() / "Applications"
BADGE = CORE / "tools" / "mac_desktop" / "DevBadge.swift"

# Stands in for the bundled core: the window app runs Resources/bridge/tools/first_run.py with --from-app,
# which would copy the core over the released one. This starts the checkout instead.
LAUNCHER = '''"""Made by tools/dev_app.py: start the checkout with the sample workspace."""
import json
import os
import sys

PYTHON, CORE, WORKSPACE = {python!r}, {core!r}, {workspace!r}
script = os.path.join(CORE, "tools", "first_run.py")
for path in (PYTHON, script, os.path.join(WORKSPACE, "data", "profile.yaml")):
    if not os.path.isfile(path):
        print("DAYSHIRUBE_ERROR=" + json.dumps("Missing: " + path + "\\nRun python3 tools/dev_app.py create again."), flush=True)
        sys.exit(1)
os.environ.pop("BRIDGE_HOME", None)
os.environ["BRIDGE_REMOTE_PORT"] = "{remote_port}"
args = [a for a in sys.argv[1:] if a != "--from-app"]
os.execv(PYTHON, [PYTHON, script, *args, "--workspace", WORKSPACE, "--port", "{port}", "--detach", "--app"])
'''


def launcher(workspace: Path, python: str | None = None) -> str:
    return LAUNCHER.format(python=python or sys.executable, core=str(CORE), workspace=str(workspace), port=PORT, remote_port=REMOTE_PORT)


def _outside_everyday_data(home: Path) -> None:
    import first_run
    if home == CORE or CORE in home.parents:
        raise SystemExit("Put the development data outside this checkout.")
    everyday = first_run.find_workspace(None)
    if everyday and (home == everyday or everyday in home.parents or home in everyday.parents):
        raise SystemExit(f"{home} overlaps the everyday workspace ({everyday}). Choose another folder with --home.")


def make_data(home: Path) -> Path:
    """Make a fictional workspace. Nothing outside `home` is changed."""
    node = shutil.which("node")
    if not node:
        raise SystemExit("Node.js is needed to make the sample data.")
    if home.exists() and any(home.iterdir()):
        raise SystemExit(f"{home} is not empty.")
    home.mkdir(parents=True, exist_ok=True)
    (home / MARK).write_text("Sample data of DayShirube Dev. `python3 tools/dev_app.py reset` replaces this folder.\n", encoding="utf-8")
    ws, work = home / "workspace", home / "work"
    subprocess.run([sys.executable, str(CORE / "tools" / "setup.py"), str(ws), "--workspace-only"], check=True, stdout=subprocess.DEVNULL)
    work.mkdir()
    script = "require(process.argv[1]).sample(process.argv[2], process.argv[3])"
    subprocess.run([node, "-e", script, str(CORE / "tests" / "sample-workspace.cjs"), str(ws), str(work)], check=True)
    return ws


def reset(home: Path) -> Path:
    """Remake the sample data. The previous set is kept once as <home>.previous."""
    if home.exists():
        if not (home / MARK).is_file():
            raise SystemExit(f"{home} was not made by this command, so it is left alone.")
        previous = home.with_name(home.name + ".previous")
        if previous.exists():
            if not (previous / MARK).is_file():
                raise SystemExit(f"{previous} was not made by this command. Move it away first.")
            shutil.rmtree(previous)
        home.rename(previous)
    return make_data(home)


def make_icon(out: Path) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        png = Path(tmp) / "icon.png"
        subprocess.run(["swift", "-module-cache-path", str(Path(tmp) / "modules"), str(BADGE),
                        str(CORE / "app/brand/bridge-192.png"), str(png)], check=True)
        subprocess.run(["/usr/bin/sips", "-s", "format", "icns", str(png), "--out", str(out)], check=True, capture_output=True)


def build_app(out: Path, workspace: Path) -> Path:
    import platform
    import mac_app
    out.mkdir(parents=True, exist_ok=True)
    final = out / f"{NAME}.app"
    if final.exists():
        try:
            owner = plistlib.loads((final / "Contents/Info.plist").read_bytes()).get("CFBundleIdentifier")
        except (OSError, plistlib.InvalidFileException):
            owner = None
        if owner != BUNDLE_ID:
            raise SystemExit(f"{final} is another app, so it is left alone.")
    with tempfile.TemporaryDirectory(dir=out, prefix=".dayshirube-dev-") as tmp:   # swap in only a finished app
        app = Path(tmp) / final.name
        tools = app / "Contents/Resources/bridge/tools"
        tools.mkdir(parents=True)
        (app / "Contents/MacOS").mkdir()
        (tools / "first_run.py").write_text(launcher(workspace), encoding="utf-8")
        (tools.parent / "app").mkdir()
        for name in ("startup.html", "startup.css"):   # shown while the checkout starts
            shutil.copyfile(CORE / "app" / name, tools.parent / "app" / name)
        with ThreadPoolExecutor() as pool:   # both compile Swift, which takes most of the time
            jobs = [pool.submit(mac_app.build_executable, app / "Contents/MacOS" / NAME, [platform.machine()], chrome_dev=True),
                    pool.submit(make_icon, app / "Contents/Resources" / f"{NAME}.icns")]
        for job in jobs:
            job.result()
        version = mac_app.release.version()
        with open(app / "Contents/Info.plist", "wb") as f:
            plistlib.dump({
                "CFBundleName": NAME, "CFBundleDisplayName": NAME, "CFBundleIdentifier": BUNDLE_ID,
                "CFBundleExecutable": NAME, "CFBundleIconFile": NAME, "CFBundlePackageType": "APPL",
                "CFBundleShortVersionString": version, "CFBundleVersion": version, "LSMinimumSystemVersion": mac_app.MIN_MACOS,
                "NSPrincipalClass": "NSApplication", "NSHighResolutionCapable": True,
                "NSLocationUsageDescription": "ブラウザの天気で現在地から近くの空港を選択するために使います。",
                "NSMicrophoneUsageDescription": "チャットの音声入力と録音のために、マイクを使います。",
                "NSSpeechRecognitionUsageDescription": "チャットの音声入力のために、音声認識を使います。",
                "NSAppTransportSecurity": {"NSAllowsLocalNetworking": True},
            }, f)
        mac_app.sign(app, "-")
        shutil.rmtree(final, ignore_errors=True)
        app.rename(final)
    return final


def responding(workspace: Path) -> bool:
    import first_run
    return first_run.serving_root(PORT, workspace) == str(workspace)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="dev_app.py", description="Build and manage DayShirube Dev, which runs this checkout with sample data.")
    parser.add_argument("command", choices=("create", "reset", "stop", "status", "chrome", "chrome-remove", "browse", "browse-remove"))
    parser.add_argument("--home", type=Path, default=DEFAULT_HOME, help="folder for the sample data")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="folder for the app")
    a = parser.parse_args(argv)
    home, out = a.home.expanduser().resolve(), a.out.expanduser().resolve()
    workspace = home / "workspace"
    if sys.platform != "darwin":
        raise SystemExit("DayShirube Dev is for macOS. Elsewhere, run tasks.py serve with another BRIDGE_HOME and port.")
    if not (CORE / ".git").exists():
        raise SystemExit("Run this from a Git checkout of DayShirube.")
    if a.command in ("chrome", "chrome-remove", "browse", "browse-remove"):
        from chrome_dev import register
        register(out / f"{NAME}.app" / "Contents/MacOS" / NAME,
                 Path.home() / "Library/Application Support/Google/Chrome", remove=a.command.endswith("-remove"), browse=a.command.startswith("browse"))
        return 0
    import autostart_mac
    if a.command == "status":
        app = out / f"{NAME}.app"
        print(f"App:    {app if app.is_dir() else 'not built'}\nData:   {workspace if workspace.is_dir() else 'not made'}\n"
              f"Server: {'running at' if responding(workspace) else 'not running at'} http://localhost:{PORT}/")
        return 0
    _outside_everyday_data(home)
    if a.command in ("reset", "stop"):
        print("Stopped the server." if autostart_mac.stop_session(workspace, PORT) else "The server was not running.")
        if a.command == "stop":
            return 0
        print(f"Sample data: {reset(home)}")
        return 0
    if not (home / MARK).is_file():
        make_data(home)
    print(f"Sample data: {workspace}")
    print(f"App: {build_app(out, workspace)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
