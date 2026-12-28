"""Windows x64 用の Python・Node.js・WebView2 ランチャー同梱 ZIP を作る。"""
from __future__ import annotations

import argparse
import hashlib
import os
import re
import shutil
import subprocess
import tarfile
import tempfile
import zipfile
from pathlib import Path, PurePosixPath
from urllib.parse import quote

import node_runtime
import release


PY_RELEASE = "20261201"
PY_VERSION = "3.13.18"
PY_BASE = f"https://github.com/astral-sh/python-build-standalone/releases/download/{PY_RELEASE}/"
PY_PREFIX = f"cpython-{PY_VERSION}+{PY_RELEASE}-x86_64-pc-windows-msvc-"
PY_RUNTIME = PY_PREFIX + "install_only_stripped.tar.gz"
PY_LICENSES = PY_PREFIX + "pgo-full.tar.zst"
YAML_WHEEL = "pyyaml-6.0.4-cp313-cp313-win_amd64.whl"   # 版は requirements-pyyaml.txt とそろえる
YAML_SHA256 = "0a3a351f04dc124f9357512bdb80ac37cd1750cf1371da33e7cbb96d80ac865f"
YAML_URL = "https://files.pythonhosted.org/packages/bd/09/e785d2a9d64de2449cc3aecaa03f1c34670d7a688dc00da7246a858b7e8f/" + YAML_WHEEL
TRUSTSTORE_WHEEL = "truststore-0.10.5-py3-none-any.whl"
TRUSTSTORE_URL = "https://files.pythonhosted.org/packages/51/e9/3a7820be2bb0fe53b6bc9c3be26d3d1158004e4c3ab953aa6840b955b1e9/" + TRUSTSTORE_WHEEL
WEBVIEW_VERSION = "1.0.4370.26"
WEBVIEW_PACKAGE = f"microsoft.web.webview2.{WEBVIEW_VERSION}.nupkg"
WEBVIEW_URL = f"https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/{WEBVIEW_VERSION}/{WEBVIEW_PACKAGE}"
CACHE = release.DIST / "cache" / "windows-x64"


def _fetch(name: str, url: str, digest: str) -> Path:
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / name
    if path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == digest:
        return path
    with tempfile.TemporaryDirectory(dir=CACHE) as directory:
        staged = Path(directory) / name
        subprocess.run(["curl", "-fsSL", "--retry", "3", "-o", str(staged), url], check=True)
        if hashlib.sha256(staged.read_bytes()).hexdigest() != digest:
            raise ValueError(f"{name} の SHA-256 が合いません")
        staged.replace(path)
    return path


def _copy_files(archive: tarfile.TarFile, prefix: str, target: Path) -> None:
    for member in archive:
        if not member.isfile() or not member.name.startswith(prefix):
            continue
        relative = PurePosixPath(member.name.removeprefix(prefix))
        if relative.is_absolute() or ".." in relative.parts:
            raise ValueError(f"アーカイブ内のパスが不正です: {member.name}")
        dest = target.joinpath(*relative.parts)
        dest.parent.mkdir(parents=True, exist_ok=True)
        with archive.extractfile(member) as source, dest.open("wb") as output:
            shutil.copyfileobj(source, output)


def _windows_compiler() -> tuple[Path, str | None]:
    if os.name == "nt":
        system = Path(os.environ.get("SystemRoot", r"C:\Windows"))
        path_converter = None
    else:
        path_converter = shutil.which("wslpath")
        if not path_converter:
            raise RuntimeError("DayShirube.exe のビルドは Windows または WSL で実行してください")
        system = Path(subprocess.check_output([path_converter, "-u", r"C:\Windows"], text=True).strip())
    csc = system / "Microsoft.NET" / "Framework64" / "v4.0.30319" / "csc.exe"
    if not csc.is_file():
        raise RuntimeError("Windows の .NET Framework C# コンパイラが見つかりません")
    return csc, path_converter


def _build_launcher(root: Path, package: Path, csc: Path, path_converter: str | None) -> None:
    def winpath(path: Path) -> str:
        if path_converter is None:
            return str(path)
        return subprocess.check_output([path_converter, "-aw", str(path)], text=True).strip()

    assemblies = ("Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll")
    members = {**{name: f"lib/net462/{name}" for name in assemblies},
               "WebView2Loader.dll": "runtimes/win-x64/native/WebView2Loader.dll",
               "licenses/WebView2-LICENSE.txt": "LICENSE.txt",
               "licenses/WebView2-NOTICE.txt": "NOTICE.txt"}
    with zipfile.ZipFile(package) as sdk:
        for name, member in members.items():
            target = root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(sdk.read(member))

    certificates = [pin.strip().upper() for pin in os.environ.get("DAYSHIRUBE_UPDATE_CERT_SHA256", "").split(",") if pin.strip()]
    if any(not re.fullmatch(r"[A-F0-9]{64}", pin) for pin in certificates):
        raise ValueError("DAYSHIRUBE_UPDATE_CERT_SHA256 must contain SHA-256 certificate fingerprints")
    signing = root / "BuildSigning.cs"
    values = ", ".join(f'"{pin}"' for pin in certificates)
    signing.write_text(f"internal static class BuildSigning {{ internal static readonly string[] Certificates = {{ {values} }}; }}\n",
                       encoding="utf-8")
    try:
        source = release.APP / "tools" / "windows_desktop"
        metadata = csc.parents[3] / "System32" / "WinMetadata"
        # Embed exactly the same isolated-world policy as the Mac app.
        swift = (source.parent / "mac_desktop" / "DayShirube.swift").read_text(encoding="utf-8")
        policy = root / "WebAssist.js"
        script = re.search(r'let WEB_ASSIST_JS = #"""\n(.+?)\n"""#', swift, re.DOTALL)
        if not script:
            raise ValueError("Missing shared Web assistance script")
        policy.write_text(script[1], encoding="utf-8")
        subprocess.run([str(csc), "/nologo", "/target:winexe", "/platform:x64", "/optimize+", "/codepage:65001",
                        f"/resource:{winpath(policy)},WebAssist.js",
                        f"/out:{winpath(root / 'DayShirube.exe')}", f"/win32icon:{winpath(release.APP / 'app/brand/bridge.ico')}",
                        f"/win32manifest:{winpath(source / 'DayShirube.manifest')}",
                        "/reference:System.Windows.Forms.dll", "/reference:System.Drawing.dll", "/reference:System.Web.Extensions.dll",
                        "/reference:System.Security.dll", "/reference:System.Runtime.dll", "/reference:System.Runtime.InteropServices.WindowsRuntime.dll",
                        *(f"/reference:{winpath(metadata / ('Windows.' + name + '.winmd'))}" for name in ("Security", "Foundation")),
                        *(f"/reference:{winpath(root / name)}" for name in assemblies),
                        winpath(source / "WindowsHello.cs"), winpath(source / "DesktopVault.cs"),
                        winpath(source / "DayShirube.cs"), winpath(source / "DesktopLifetime.cs"), winpath(source / "WebPanels.cs"),
                        winpath(source / "StartupCover.cs"), winpath(source / "WindowsUpdate.cs"), winpath(source / "StorePackage.cs"), winpath(signing)], check=True)
        subprocess.run([str(csc), "/nologo", "/target:winexe", "/platform:x64", "/optimize+", "/codepage:65001",
                        f"/out:{winpath(root / 'DayShirube.Notification.exe')}",
                        f"/win32icon:{winpath(release.APP / 'app/brand/bridge.ico')}",
                        "/reference:System.Windows.Forms.dll", "/reference:System.Drawing.dll",
                        winpath(source / "DayShirubeNotification.cs")], check=True)
    finally:
        signing.unlink()
        (root / "WebAssist.js").unlink(missing_ok=True)


def build(*, preview: bool = False) -> Path:
    csc, path_converter = _windows_compiler()
    runtime = _fetch(PY_RUNTIME, PY_BASE + quote(PY_RUNTIME),
                     "cf57a88854708ab4db73fbc025cad94bc690edf199302e64c6dcad5723417382")
    licenses = _fetch(PY_LICENSES, PY_BASE + quote(PY_LICENSES),
                      "87ff3df2a1b7311f1fe831dc7f705c8102dd01377a44c9de9b30d9d3aa4f5969")
    yaml = _fetch(YAML_WHEEL, YAML_URL, YAML_SHA256)
    truststore = _fetch(TRUSTSTORE_WHEEL, TRUSTSTORE_URL, "9aaaedaefaf06d8b206278cf8b5012bc897f485a874503501e12d776df78951c")
    webview = _fetch(WEBVIEW_PACKAGE, WEBVIEW_URL, "1c0dacac84b70109b3fd42f90c53a0ba942abc3a87590d7a4e0ccd86e4a06cf4")
    with tempfile.TemporaryDirectory(dir=release.DIST) as directory:
        bundle = Path(directory)
        root = bundle / "runtime"
        with tarfile.open(runtime, "r:gz") as archive:
            _copy_files(archive, "python/", root)
        with subprocess.Popen(["zstd", "-dc", str(licenses)], stdout=subprocess.PIPE) as proc:
            with tarfile.open(fileobj=proc.stdout, mode="r|") as archive:
                _copy_files(archive, "python/licenses/", root / "licenses")
            proc.stdout.read()   # tar の末尾のパディングまで読み、zstd の完了を待つ
            if proc.wait() != 0 or not (root / "licenses").is_dir():
                raise RuntimeError("Python に組み込まれた部品のライセンス文を取得できませんでした")
        for package in (yaml, truststore):
            with zipfile.ZipFile(package) as wheel:
                wheel.extractall(root / "Lib" / "site-packages")
        if not (root / "python.exe").is_file():
            raise RuntimeError("Windows の Python が見つかりません")
        node_runtime.add("windows", root / "node")
        _build_launcher(bundle, webview, csc, path_converter)
        return release.build(windows_bundle=bundle, preview=preview)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--preview", action="store_true", help="変更履歴の取り込み前に、別名で試験用 ZIP を作る")
    print(build(preview=parser.parse_args().preview))
