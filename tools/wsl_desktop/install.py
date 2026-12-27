"""Install a per-user WSLg window, keeping the user's core and workspace separate."""

import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

SOURCE = Path(__file__).resolve().parent
CORE_TAG = "v1.12.0"
CORE_COMMIT = "c075f43276a9004960d680dd785d385c88a61a15"
REPO = "https://github.com/dayshirube/DayShirube.git"
LABEL = "DayShirube (WSL)"


def workspace(home):
    config = home / ".config/bridge/home"
    if config.is_file():
        raw = config.read_text(encoding="utf-8").strip()
        if raw:
            path = Path(raw).expanduser()
            if not path.is_absolute() or not (path / "data/profile.yaml").is_file():
                raise ValueError("The saved workspace is unavailable. Check ~/.config/bridge/home first.")
            return path.resolve()
    path = home / "DayShirube"
    if path.exists() and not (path / "data/profile.yaml").is_file() and any(path.iterdir()):
        raise ValueError("~/DayShirube is not an empty folder or a workspace.")
    return path.resolve()


def ensure_core(base, ws):
    tools = ws / "tools"
    if tools.is_symlink() or tools.exists():
        root = tools.resolve().parent
        if not tools.is_symlink() or not (root / "tools/first_run.py").is_file():
            raise ValueError("The existing workspace has no usable core link. Repair the link before installing.")
        return root
    if (ws / "data/profile.yaml").exists():
        raise ValueError("Link the existing workspace to its core with setup.py --link before installing.")
    root = base / "cores" / CORE_COMMIT
    if not root.exists():
        root.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=root.parent) as stage:
            clone = Path(stage) / "bridge"
            subprocess.run(
                ["git", "clone", "--depth=1", "--no-checkout", "--branch", CORE_TAG, REPO, str(clone)], check=True
            )
            if (
                subprocess.check_output(["git", "-C", str(clone), "rev-parse", "HEAD"], text=True).strip()
                != CORE_COMMIT
            ):
                raise ValueError("Unexpected DayShirube release commit.")
            subprocess.run(["git", "-C", str(clone), "checkout", "--detach", CORE_COMMIT], check=True)
            clone.rename(root)
    if not (root / "tools/first_run.py").is_file():
        raise ValueError("The downloaded core is incomplete.")
    return root


def prepare(base, core, ws):
    releases = base / "releases"
    releases.mkdir(exist_ok=True)
    # Keep the venv at its final path. A failed install never replaces the current one.
    folder = Path(tempfile.mkdtemp(prefix="desktop-", dir=releases))
    try:
        for name in ("app.py", "launch", "requirements.txt"):
            shutil.copyfile(SOURCE / name, folder / name)
        (folder / "launch").chmod(0o700)
        for name in ("bridge.ico", "bridge-192.png"):
            shutil.copyfile(core / "app/brand" / name, folder / name)
        (folder / "settings.json").write_text(
            json.dumps(
                {"core": str(core), "workspace": str(ws), "existing": (ws / "data/profile.yaml").is_file()}
            ),
            encoding="utf-8",
        )
        runtime = folder / "runtime"
        subprocess.run([sys.executable, "-I", "-m", "venv", str(runtime)], check=True)
        python = str(runtime / "bin/python")
        subprocess.run(
            [
                python,
                "-I",
                "-m",
                "pip",
                "--isolated",
                "--disable-pip-version-check",
                "install",
                "--only-binary=:all:",
                "--require-hashes",
                "-r",
                str(folder / "requirements.txt"),
            ],
            check=True,
        )
        subprocess.run(
            [
                python,
                "-I",
                "-c",
                (
                    "from PySide6.QtWebEngineWidgets import QWebEngineView; "
                    "from PySide6.QtWidgets import QApplication; app=QApplication([])"
                ),
            ],
            env={**os.environ, "QT_QPA_PLATFORM": "xcb"},
            check=True,
        )
        return folder
    except BaseException:
        shutil.rmtree(folder)
        raise


def quote(value):
    return "'" + value.replace("'", "''") + "'"


def shortcuts(base, distro, destination=None):
    if not distro or any(c in distro + str(base) for c in '"\r\n%'):
        raise ValueError("Unsupported WSL distribution or home directory name.")
    target = base / "desktop/launch"
    args = subprocess.list2cmdline(["-d", distro, "--", str(target)])
    legacy = subprocess.list2cmdline(["-d", distro, "--", str(base / "launch")])
    icon = subprocess.check_output(["wslpath", "-aw", str(base / "desktop/bridge.ico")], text=True).strip()
    folders = "@([Environment]::GetFolderPath('DesktopDirectory'), [Environment]::GetFolderPath('Programs'))"
    icon_dir = "Join-Path $env:LOCALAPPDATA 'Programs\\DayShirubeWSL'"
    if destination is not None:
        folders = "@(" + quote(destination) + ")"
        icon_dir = quote(destination)
    script = f"""
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$launcher=Join-Path $env:ProgramFiles 'WSL\\wslg.exe'
if (!(Test-Path -LiteralPath $launcher)) {{ throw 'WSLg missing. Run wsl --update from Windows.' }}
$sh=New-Object -ComObject WScript.Shell
$folders={folders}
$links=foreach ($folder in $folders) {{
    if (!$folder) {{ throw 'Windows shell folder is unavailable.' }}
    $path=Join-Path $folder '{LABEL}.lnk'
    $link=$sh.CreateShortcut($path)
    if ((Test-Path -LiteralPath $path) -and ($link.TargetPath -ne $launcher -or
        $link.Arguments -cnotin @({quote(args)}, {quote(legacy)}))) {{
        throw "A different shortcut already exists at $path"
    }}
    $link
}}
$dir={icon_dir}
[IO.Directory]::CreateDirectory($dir) | Out-Null
$ico=Join-Path $dir 'DayShirube.ico'
Copy-Item -LiteralPath {quote(icon)} -Destination $ico -Force
foreach ($link in $links) {{
    $link.TargetPath=$launcher
    $link.Arguments={quote(args)}
    $link.WorkingDirectory=Split-Path $launcher
    $link.IconLocation=$ico + ',0'
    $link.Description='{LABEL}'
    $link.Save()
}}
"""
    encoded = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
    subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], check=True)


def activate(base, folder, distro, destination=None):
    current = base / "desktop"
    if current.exists() and not current.is_symlink():
        raise ValueError(f"Refusing to overwrite {current}")
    previous = current.readlink() if current.is_symlink() else None
    with tempfile.TemporaryDirectory(dir=base) as stage:
        link = Path(stage) / "link"
        link.symlink_to(folder, target_is_directory=True)
        link.replace(current)
        try:
            shortcuts(base, distro, destination)
        except BaseException:
            if previous is None:
                current.unlink()
            else:
                link.symlink_to(previous, target_is_directory=True)
                link.replace(current)
            raise


def main():
    os.umask(0o077)
    home = Path.home()
    base = home / ".local/share/dayshirube-wsl"
    base.mkdir(parents=True, exist_ok=True)
    ws = workspace(home)
    core = ensure_core(base, ws)
    print("DayShirube core:", core, "\nWorkspace:", ws, flush=True)
    folder = prepare(base, core, ws)
    activate(base, folder, os.environ["WSL_DISTRO_NAME"])
    print("Installed", LABEL)


if __name__ == "__main__":
    main()
