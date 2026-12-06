"""Windows x64 用の Python 同梱 ZIP を作る。ビルド環境には curl と zstd が必要。"""
from __future__ import annotations

import hashlib
import shutil
import subprocess
import tarfile
import tempfile
import zipfile
from pathlib import Path, PurePosixPath
from urllib.parse import quote

import release


PY_RELEASE = "20261201"
PY_VERSION = "3.13.18"
PY_BASE = f"https://github.com/astral-sh/python-build-standalone/releases/download/{PY_RELEASE}/"
PY_PREFIX = f"cpython-{PY_VERSION}+{PY_RELEASE}-x86_64-pc-windows-msvc-"
PY_RUNTIME = PY_PREFIX + "install_only_stripped.tar.gz"
PY_LICENSES = PY_PREFIX + "pgo-full.tar.zst"
YAML_WHEEL = "pyyaml-6.0.3-cp313-cp313-win_amd64.whl"
YAML_URL = "https://files.pythonhosted.org/packages/97/c9/39d5b874e8b28845e4ec2202b5da735d0199dbe5b8fb85f91398814a9a46/" + YAML_WHEEL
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


def build() -> Path:
    runtime = _fetch(PY_RUNTIME, PY_BASE + quote(PY_RUNTIME),
                     "cf57a88854708ab4db73fbc025cad94bc690edf199302e64c6dcad5723417382")
    licenses = _fetch(PY_LICENSES, PY_BASE + quote(PY_LICENSES),
                      "87ff3df2a1b7311f1fe831dc7f705c8102dd01377a44c9de9b30d9d3aa4f5969")
    yaml = _fetch(YAML_WHEEL, YAML_URL, "79005a0d97d5ddabfeeea4cf676af11e647e41d81c9a7722a193022accdb6b7c")
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        with tarfile.open(runtime, "r:gz") as archive:
            _copy_files(archive, "python/", root)
        with subprocess.Popen(["zstd", "-dc", str(licenses)], stdout=subprocess.PIPE) as proc:
            with tarfile.open(fileobj=proc.stdout, mode="r|") as archive:
                _copy_files(archive, "python/licenses/", root / "licenses")
            proc.stdout.read()   # tar の末尾のパディングまで読み、zstd の完了を待つ
            if proc.wait() != 0 or not (root / "licenses").is_dir():
                raise RuntimeError("Python に組み込まれた部品のライセンス文を取得できませんでした")
        with zipfile.ZipFile(yaml) as wheel:
            wheel.extractall(root / "Lib" / "site-packages")
        if not (root / "python.exe").is_file():
            raise RuntimeError("Windows の Python が見つかりません")
        return release.build(windows_runtime=root)


if __name__ == "__main__":
    print(build())
