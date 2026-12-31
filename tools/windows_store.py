"""Build the Microsoft Store package (MSIX) from the standard Windows payload. Run it on Windows with the Windows SDK.

  python tools/windows_store.py --test      a package with a test identity, to install on a test PC after signing it
  python tools/windows_store.py             the package to submit; the identity comes from Partner Center > Product identity:
    DAYSHIRUBE_STORE_NAME, DAYSHIRUBE_STORE_PUBLISHER, DAYSHIRUBE_STORE_PUBLISHER_DISPLAY_NAME

The package is unsigned: the Store signs it after certification.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from xml.sax.saxutils import escape
from zipfile import ZipFile

import release
import windows_app
from core_edits import HASHES

SOURCE = release.APP / "tools" / "windows_desktop"
MANIFEST = "AppxManifest.xml"
PACKAGE = "DayShirube.msix"
LEFT_OUT = ("tests/",)   # not needed to run, and the Store wants ANSI file names
TEST_IDENTITY = {"NAME": "DayShirube.StoreTest", "PUBLISHER": "CN=DayShirube Store Test",
                 "PUBLISHER_DISPLAY_NAME": "DayShirube Test", "DISPLAY_NAME": "DayShirube Store Test"}


def identity() -> dict[str, str]:
    """The values that Partner Center assigned. They must match exactly, so there is no default."""
    names = {key: "DAYSHIRUBE_STORE_" + key for key in ("NAME", "PUBLISHER", "PUBLISHER_DISPLAY_NAME")}
    values = {key: os.environ.get(name, "").strip() for key, name in names.items()}
    if missing := [names[key] for key, value in values.items() if not value]:
        raise ValueError("Set the Product identity values of Partner Center: " + ", ".join(missing))
    return {**values, "DISPLAY_NAME": "DayShirube"}


def package_version(version: str) -> str:
    """The Store keeps the fourth number for itself and does not accept 0 as the first one."""
    parts = release.vtuple(version)
    if len(parts) != 3 or parts[0] == 0 or max(parts) > 65535:
        raise ValueError(f"Not a valid package version: {version}")
    return ".".join(map(str, parts)) + ".0"


def manifest(values: dict[str, str], version: str) -> str:
    text = (SOURCE / MANIFEST).read_text(encoding="utf-8")
    for key, value in {**values, "VERSION": package_version(version)}.items():
        text = text.replace("{{" + key + "}}", escape(value, {'"': "&quot;"}))
    if left := re.findall(r"\{\{[A-Z_]+\}\}", text):
        raise ValueError(f"No value for {left}")
    return text


def prepare(payload: Path, values: dict[str, str], version: str) -> None:
    """Turn the unpacked Windows ZIP into the folder that MakeAppx packs."""
    for folder in LEFT_OUT:
        shutil.rmtree(payload / folder, ignore_errors=True)
    hashes = json.loads((payload / HASHES).read_text(encoding="utf-8"))
    kept = {name: digest for name, digest in hashes.items() if not name.startswith(LEFT_OUT)}
    (payload / HASHES).write_text(json.dumps(kept, indent=0) + "\n", encoding="utf-8")
    listed = (payload / "MANIFEST.txt").read_text(encoding="utf-8").splitlines()
    (payload / "MANIFEST.txt").write_text("\n".join(x for x in listed if not x.startswith(LEFT_OUT)) + "\n", encoding="utf-8")
    if odd := [p.relative_to(payload).as_posix() for p in payload.rglob("*") if not p.name.isascii()]:
        raise ValueError(f"The Store does not accept these file names: {odd[:5]}")
    shutil.copytree(SOURCE / "store", payload / "store")
    (payload / MANIFEST).write_text(manifest(values, version), encoding="utf-8")


def find_makeappx() -> str | None:
    if found := shutil.which("makeappx"):
        return found
    kits = Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Windows Kits" / "10" / "bin"
    tools = [p for p in kits.glob("10.*/x64/makeappx.exe")]
    return str(max(tools, key=lambda p: tuple(map(int, p.parts[-3].split("."))))) if tools else None


def build(*, test: bool, makeappx: str, bundle: Path | None = None) -> Path:
    if os.name != "nt":
        raise RuntimeError("Build the Store package on Windows")
    values = TEST_IDENTITY if test else identity()
    version = release.version()
    package_version(version)
    bundle = bundle or windows_app.build(preview=test)
    output = release.DIST / ("windows-store-test" if test else "windows-store")
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output) as directory:
        with ZipFile(bundle) as package:
            package.extractall(directory)
        payload = Path(directory) / "bridge"
        if (payload / "VERSION").read_text(encoding="utf-8").strip() != version or not (payload / "DayShirube.exe").is_file():
            raise ValueError("The Windows ZIP does not match this version")
        prepare(payload, values, version)
        # The installed folder is read-only, so Python could never cache its bytecode there.
        subprocess.run([str(payload / "runtime" / "python.exe"), "-m", "compileall", "-q", "--invalidation-mode", "unchecked-hash",
                        "-s", str(payload), str(payload / "tools"), str(payload / "runtime" / "Lib")], check=True)
        subprocess.run([makeappx, "pack", "/o", "/h", "SHA256", "/d", str(payload), "/p", str(output / PACKAGE)],
                       check=True, stdout=subprocess.DEVNULL)
    return output / PACKAGE


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--test", action="store_true", help="use a test identity")
    parser.add_argument("--makeappx", default=find_makeappx(), help="path to MakeAppx.exe")
    options = parser.parse_args()
    if not options.makeappx:
        parser.error("Install the Windows SDK or pass --makeappx PATH")
    print(build(test=options.test, makeappx=options.makeappx))
