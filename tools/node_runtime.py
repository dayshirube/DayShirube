"""The Node.js that ships inside the desktop apps (bookkeeping and slide export need it).

Building: tools/mac_app.py and tools/windows_app.py call add(). The version and the SHA-256 of every archive are pinned
here; to update, change VERSION and ARCHIVES together (https://nodejs.org/dist/v<version>/SHASUMS256.txt) and try both apps.
Running: first_run.py puts folder() at the end of PATH, so a Node.js that the user installed is still used first.

Layout, next to the bundled Python:
  Mac      Contents/Resources/node-<arm64|x86_64>/{node,node_modules/npm}
  Windows  runtime/node/{node.exe,node_modules/npm}
"""
from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

VERSION = "24.24.0"   # the active LTS line
BASE = f"https://nodejs.org/dist/v{VERSION}/"
NPM_VERSION = "11.21.3"   # the npm inside the archives (checked by tools/deps_watch.py)
ARCHIVES = {   # target: (file name, SHA-256)
    "arm64": (f"node-v{VERSION}-darwin-arm64.tar.xz", "b44dda7ea8b483f634fc68905757ce3f75f20a52467d748a12dfc364eb605960"),
    "x86_64": (f"node-v{VERSION}-darwin-x64.tar.xz", "9f749d88dc6e897408052afabe47634f9543b3f79a1e019324cbc8adba4c4862"),
    "windows": (f"node-v{VERSION}-win-x64.zip", "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc"),
}
CACHE = Path(__file__).resolve().parent.parent / "dist" / "cache" / "node"
NPM = "node_modules/npm/"
NPM_UNUSED = ("docs/", "man/")


def fetch(target: str) -> Path:
    """The official archive, downloaded once and checked against the pinned SHA-256."""
    name, digest = ARCHIVES[target]
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / name
    if path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == digest:
        return path
    with tempfile.TemporaryDirectory(dir=CACHE) as directory:
        staged = Path(directory) / name
        subprocess.run(["curl", "-fsSL", "--retry", "3", "-o", str(staged), BASE + name], check=True)
        if hashlib.sha256(staged.read_bytes()).hexdigest() != digest:
            raise ValueError(f"SHA-256 mismatch: {name}")
        staged.replace(path)
    return path


def _destination(member: str) -> str | None:
    """Where a file of the official archive goes. None for the files that are left out."""
    relative = member.partition("/")[2]   # without node-v<version>-<platform>/
    if relative in ("bin/node", "node.exe", "LICENSE"):
        return relative.rpartition("/")[2]
    relative = relative.removeprefix("lib/")
    if relative.startswith(NPM) and not relative.removeprefix(NPM).startswith(NPM_UNUSED):
        if ".." in PurePosixPath(relative).parts:
            raise ValueError(f"Unsafe path in the archive: {member}")
        return relative
    return None


def add(target: str, folder: Path) -> Path:
    """Put node, npm and the license into folder."""
    def write(name: str, source) -> None:
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        with source, path.open("wb") as output:
            shutil.copyfileobj(source, output)

    archive = fetch(target)
    if archive.suffix == ".zip":
        with zipfile.ZipFile(archive) as z:
            for item in z.infolist():
                if not item.is_dir() and (name := _destination(item.filename)):
                    write(name, z.open(item))
    else:
        with tarfile.open(archive) as tar:
            for member in tar:
                if member.isfile() and (name := _destination(member.name)):
                    write(name, tar.extractfile(member))
    exe = folder / ("node.exe" if target == "windows" else "node")
    for path in (exe, folder / NPM / "bin/npm-cli.js", folder / "LICENSE"):
        if not path.is_file():
            raise RuntimeError(f"Missing in {archive.name}: {path.name}")
    exe.chmod(0o755)
    return exe


def folder(executable: str | None = None) -> Path | None:
    """The folder of the bundled Node.js, found from the bundled Python that is running. None outside the apps."""
    python = Path(executable or sys.executable)
    if ".app/Contents/Resources/python-" in python.as_posix():
        home = python.parent.parent   # python-<arch>/bin/python3
        found = home.with_name(home.name.replace("python-", "node-", 1))
        return found if (found / "node").is_file() else None
    found = python.parent / "node"
    return found if (found / "node.exe").is_file() else None


def with_path(path: str, executable: str | None = None) -> str:
    """PATH with the bundled Node.js at the end."""
    found = folder(executable)
    parts = [p for p in path.split(os.pathsep) if p]
    return os.pathsep.join([*parts, str(found)]) if found and str(found) not in parts else path
