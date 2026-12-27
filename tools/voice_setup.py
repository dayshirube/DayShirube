"""Get whisper.cpp and its model for local dictation: download them, or take files the person brought along.

macOS installs whisper.cpp with Homebrew. Windows and Linux use the official build below. Every file is checked
against the digest here, so a file from a USB stick or a shared folder is as safe as a download.
"""
from __future__ import annotations

import hashlib
import os
import platform
import shutil
import subprocess
import tarfile
import tempfile
import threading
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

HOME = Path.home() / ".cache" / "dayshirube" / "whisper"
MODEL_NAME = "ggml-large-v3-turbo-q5_0.bin"
# (url, size, sha256). MIT, from the whisper.cpp project
MODEL = (f"https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/{MODEL_NAME}", 574041195,
         "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2")
VERSION = "1.9.2"   # later releases (up to 1.9.6) come without builds
RELEASE = f"https://github.com/ggml-org/whisper.cpp/releases/download/v{VERSION}"
BUILDS = {
    ("Windows", "x86_64"): (f"{RELEASE}/whisper-bin-x64.zip", 8194445, "49dcc16de826f20bd53d44f947a1ae49dfa81f86cad67a64d80820cb192d674a"),
    ("Linux", "x86_64"): (f"{RELEASE}/whisper-bin-ubuntu-x64.tar.gz", 9497583, "46811a3ecf584307480a220b9ef5ff81b7b22dc41577cbc274ce3afc61f753b1"),
    ("Linux", "arm64"): (f"{RELEASE}/whisper-bin-ubuntu-arm64.tar.gz", 4572842, "7e26fa6a36d9174d5c0bf033ccbc026c3b5e569e2ee787058241346ef5392719"),
}
FILE_MAX = MODEL[1]
RUNTIME = ("msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll", "vcomp140.dll")   # the Windows build needs them
RUNTIME_URL = "https://aka.ms/vs/17/release/vc_redist.x64.exe"
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

PREP = {"running": False, "step": "", "done": 0, "total": 0, "error": ""}
_LOCK = threading.Lock()


def model_path() -> Path:
    return HOME / MODEL_NAME


def build() -> tuple[str, int, str] | None:
    machine = platform.machine().lower()
    return BUILDS.get((platform.system(), {"amd64": "x86_64", "aarch64": "arm64"}.get(machine, machine)))


def tool_dir() -> Path:
    return HOME / f"whisper.cpp-{VERSION}"


def _exe(name: str) -> str:
    return name + (".exe" if platform.system() == "Windows" else "")


def cli() -> str | None:
    """whisper-cli: on the PATH, in Homebrew's folders (serve can have a short PATH), or the build kept here."""
    if platform.system() == "Windows":
        from windows_cli import find_executable
        # Keep the preview's existing installation usable after upgrading.
        legacy = HOME / "whisper-cpp-1.9.2-x64"
        return find_executable(("whisper-cli.exe", "whisper-cpp.exe"), tool_dir(), legacy, HOME, HOME / "bin")
    for name in ("whisper-cli", "whisper-cpp"):
        if p := shutil.which(name):
            return p
    for p in (Path("/opt/homebrew/bin/whisper-cli"), Path("/usr/local/bin/whisper-cli"), tool_dir() / _exe("whisper-cli")):
        if p.is_file():
            return str(p)
    return None


def brew() -> str | None:
    if p := shutil.which("brew"):
        return p
    return next((d for d in ("/opt/homebrew/bin/brew", "/usr/local/bin/brew") if Path(d).exists()), None)


def status() -> dict:
    has_cli, has_model, b = bool(cli()), model_path().is_file(), build()
    files = [{"id": id_, "name": url.rsplit("/", 1)[1], "url": url, "size": size, "ready": ready}
             for id_, (url, size, _digest), ready in ([("tool", b, has_cli)] if b else []) + [("model", MODEL, has_model)]]
    return {"ready": has_cli and has_model, "cli": has_cli, "model": has_model,
            "can_prepare": has_cli or bool(b) or (platform.system() == "Darwin" and bool(brew())),
            "size_mb": round(MODEL[1] / 1e6), "files": files, "homebrew": platform.system() == "Darwin",
            "runtime_url": RUNTIME_URL if not has_cli and _runtime_missing() else "", "prep": dict(PREP)}


def _receive(read, size: int, dest: Path) -> str:
    """Write `size` bytes from read(n) to dest and return their sha256. A shorter source ends the loop early."""
    seen, left = hashlib.sha256(), size
    with dest.open("wb") as f:
        while left and (chunk := read(min(left, 1 << 20))):
            f.write(chunk)
            seen.update(chunk)
            left -= len(chunk)
            PREP["done"] = size - left
    return seen.hexdigest()


def _download(item: tuple[str, int, str], dest: Path) -> None:
    url, size, digest = item
    PREP.update(done=0, total=size)
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "DayShirube"}), timeout=60) as r:
            got = _receive(r.read, size, dest)
    except (urllib.error.URLError, ConnectionError, TimeoutError) as ex:
        raise ValueError("配布元につながりませんでした。別の PC などで取り寄せたファイルからも入れられます") from ex
    if got != digest:
        raise ValueError("取り寄せたファイルが公開されているものと一致しません。もう一度準備してください")


def _runtime_missing() -> bool:
    system = Path(os.environ.get("SystemRoot") or r"C:\Windows") / "System32"
    return platform.system() == "Windows" and not all((system / name).is_file() for name in RUNTIME)


def _check_runtime() -> None:
    if _runtime_missing():
        raise ValueError("Microsoft Visual C++ の実行部品が足りません。入れてから、もう一度お試しください")


def _wanted(name: str) -> bool:
    base = name.lower()
    if base in ("whisper-cli", "whisper-server", "whisper-cli.exe", "whisper-server.exe", "license"):
        return True
    return base.startswith(("whisper", "ggml", "libwhisper", "libggml")) and (base.endswith((".dll", ".so")) or ".so." in base)


def _unpack(archive: Path, dest: Path) -> None:
    """Copy the two programs and their libraries, flat. Only the last part of each name is used."""
    dest.mkdir(parents=True)
    if zipfile.is_zipfile(archive):
        with zipfile.ZipFile(archive) as z:
            for info in z.infolist():
                name = info.filename.rsplit("/", 1)[-1]
                if not info.is_dir() and _wanted(name):
                    with z.open(info) as src, (dest / name).open("wb") as out:
                        shutil.copyfileobj(src, out)
        return
    with tarfile.open(archive, "r:gz") as t:
        for m in t:
            name = m.name.rsplit("/", 1)[-1]
            if not _wanted(name):
                continue
            if m.issym():
                (dest / name).symlink_to(m.linkname.rsplit("/", 1)[-1])
            elif m.isfile():
                with t.extractfile(m) as src, (dest / name).open("wb") as out:
                    shutil.copyfileobj(src, out)
                (dest / name).chmod(0o755)


def _install_tool(archive: Path, work: Path) -> None:
    _check_runtime()
    new = work / "tool"
    _unpack(archive, new)
    try:   # company rules can block programs, and an old Linux can lack a library: find out before calling it ready
        ran = subprocess.run([str(new / _exe("whisper-cli")), "--help"], stdin=subprocess.DEVNULL, capture_output=True,
                             timeout=60, creationflags=NO_WINDOW).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        ran = False
    if not ran:
        raise ValueError("聞き取りのプログラムを動かせませんでした。PC の管理の設定で止められている可能性があります")
    shutil.rmtree(tool_dir(), ignore_errors=True)
    new.rename(tool_dir())


def _work() -> Path:
    HOME.mkdir(parents=True, exist_ok=True)
    for old in HOME.glob(".new-*"):   # left by a run that was cut off
        if time.time() - old.stat().st_mtime > 86400:
            shutil.rmtree(old, ignore_errors=True)
    return Path(tempfile.mkdtemp(prefix=".new-", dir=HOME))


def _brew_install() -> None:
    b = brew()
    if platform.system() != "Darwin" or not b:
        raise ValueError("whisper.cpp（whisper-cli）を入れてください")
    env = {**os.environ, "HOMEBREW_NO_AUTO_UPDATE": "1", "HOMEBREW_NO_ANALYTICS": "1", "HOMEBREW_NO_ENV_HINTS": "1"}
    p = subprocess.run([b, "install", "whisper-cpp"], capture_output=True, text=True, timeout=1800, env=env)
    if p.returncode != 0 or not cli():
        raise ValueError("whisper.cpp を入れられませんでした: " + (p.stderr or p.stdout).strip()[-300:])


def _run() -> None:
    work = None
    try:
        work = _work()
        if not cli():
            PREP["step"] = "install"
            if item := build():
                _check_runtime()   # say so before the download
                _download(item, work / "archive")
                _install_tool(work / "archive", work)
            else:
                _brew_install()
        if not model_path().is_file():
            PREP["step"] = "model"
            _download(MODEL, work / "model")
            os.replace(work / "model", model_path())
        PREP["step"] = "done"
    except Exception as ex:   # shown on the screen
        PREP.update(step="error", error=str(ex))
    finally:
        if work:
            shutil.rmtree(work, ignore_errors=True)
        PREP["running"] = False


def prepare() -> dict:
    """Get what is missing in the background; status()["prep"] tells how far it is."""
    with _LOCK:
        if not PREP["running"] and not status()["ready"]:
            PREP.update(running=True, step="start", done=0, total=0, error="")
            threading.Thread(target=_run, daemon=True).start()
    return status()


def add_file(read, size: int) -> dict:
    """Take one file the person chose: the model or the archive of the program, told apart by size and digest."""
    b = build()
    item = next((x for x in (MODEL, b) if x and x[1] == size), None)
    if not item:
        raise ValueError("このファイルは使えません。一覧にあるファイルを選んでください")
    with _LOCK:
        if PREP["running"]:
            raise ValueError("準備の途中です。終わってからもう一度選んでください")
        PREP.update(running=True, step="file", done=0, total=size, error="")
    work = None
    try:
        work = _work()
        if _receive(read, size, work / "file") != item[2]:
            raise ValueError("ファイルの中身が公開されているものと一致しません。取り寄せ直してください")
        if item is MODEL:
            os.replace(work / "file", model_path())
        else:
            _install_tool(work / "file", work)
    finally:
        if work:
            shutil.rmtree(work, ignore_errors=True)
        PREP.update(running=False, step="")
    return status()
