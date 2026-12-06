"""Build a per-user Windows setup executable from the standard Windows payload."""
from __future__ import annotations

import argparse
import hashlib
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZipFile

import release
import windows_app


BOOTSTRAPPER = "MicrosoftEdgeWebview2Setup.exe"
BOOTSTRAPPER_URL = "https://go.microsoft.com/fwlink/p/?LinkId=2124703"
BOOTSTRAPPER_SHA256 = "10fd2720374297d03886c70bb3ef26dcdf985d55b30ef885da05233037fa0375"
SETUP = "DayShirube-Setup.exe"


def checksum(installer: Path) -> Path:
    checksum_file = installer.with_suffix(".exe.sha256")
    checksum_file.write_text(f"{hashlib.sha256(installer.read_bytes()).hexdigest()}  {installer.name}\n", encoding="ascii")
    return checksum_file


def build(*, preview: bool, compiler: str, bundle: Path | None = None) -> Path:
    version = release.version()
    release.vtuple(version)
    bootstrapper = windows_app._fetch(BOOTSTRAPPER, BOOTSTRAPPER_URL, BOOTSTRAPPER_SHA256)
    bundle = bundle or windows_app.build(preview=preview)
    output = release.DIST / ("windows-preview" if preview else "windows")
    output.mkdir(parents=True, exist_ok=True)
    win_compiler = os.name == "nt" or compiler.lower().endswith(".exe")

    def compiler_path(path: Path) -> str:
        path = path.resolve()
        if win_compiler and os.name != "nt":
            return subprocess.check_output(["wslpath", "-aw", str(path)], text=True).strip()
        return str(path)

    with tempfile.TemporaryDirectory(dir=output) as staging:
        stage = Path(staging)
        with ZipFile(bundle) as package:
            package.extractall(stage)
        payload = stage / "bridge"
        if (payload / "VERSION").read_text(encoding="utf-8").strip() != version or not (payload / "DayShirube.exe").is_file():
            raise ValueError("The Windows ZIP does not match the installer version")
        prefix = "/" if win_compiler else "-"
        values = {"PAYLOAD": compiler_path(payload), "SETUP_EXE": compiler_path(stage / SETUP),
                  "BOOTSTRAPPER": compiler_path(bootstrapper), "APP_VERSION": version,
                  "APP_ID": "DayShirubePreview" if preview else "DayShirube",
                  "APP_LABEL": "DayShirube Preview" if preview else "DayShirube"}
        setup_script = release.APP / "tools" / "windows_desktop" / "DayShirube.nsi"
        subprocess.run([compiler, f"{prefix}INPUTCHARSET", "UTF8", *(f"{prefix}D{k}={v}" for k, v in values.items()),
                        compiler_path(setup_script)], check=True)
        (stage / SETUP).replace(output / SETUP)
    checksum(output / SETUP)
    return output / SETUP


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--preview", action="store_true", help="Build a separate local preview install")
    parser.add_argument("--makensis", default=shutil.which("makensis") or shutil.which("makensis.exe"), help="Path to the NSIS compiler")
    options = parser.parse_args()
    if not options.makensis:
        parser.error("Install NSIS or pass --makensis PATH")
    print(build(preview=options.preview, compiler=options.makensis))
