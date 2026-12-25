"""Get the AI for "Finish as a photo" (wardrobe pack): a private Python, its packages, FASHN VTON 1.5 and DWPose.

Runs as its own process, so a restart of serve does not cut it off. Progress goes to HOME/setup.json. Every file is
compared with the digest here. FASHN's human parser is left out on purpose: its terms do not allow commercial use, and
the settings used here (flat-lay garment, no masking) never read its result.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import urllib.error
import urllib.request

HOME = Path(os.environ.get("DAYSHIRUBE_WARDROBE_FINISH") or Path.home() / ".cache" / "dayshirube" / "wardrobe-finish")
VERSION = "1"   # raise it when anything below changes: an older copy is then prepared again
PYTHON = ("https://github.com/astral-sh/python-build-standalone/releases/download/20261201/"
          "cpython-3.13.18%2B20261201-aarch64-apple-darwin-install_only_stripped.tar.gz", 25542879,
          "268742d897c489ab565f7d6d00079ddf27cf5960abae4901dfb9abe51a774474")
# Apache-2.0: https://github.com/fashn-AI/fashn-vton-1.5 and the two model pages on Hugging Face
WEIGHTS = {
    "weights/model.safetensors": (
        "https://huggingface.co/fashn-ai/fashn-vton-1.5/resolve/b56146615d758bcdfa0af3083b567c459ac8cde5/model.safetensors",
        1943668048, "d6cd38286885bc29fa487ea9383f80ffeb95862e7747c630d42c5d3c05bdd35a"),
    "weights/dwpose/yolox_l.onnx": (
        "https://huggingface.co/fashn-ai/DWPose/resolve/548b5df25b84d9f4aac0611dfa1c2a7a12f15571/yolox_l.onnx",
        216746733, "7860ae79de6c89a3c1eb72ae9a2756c0ccfbe04b7791bb5880afabd97855a411"),
    "weights/dwpose/dw-ll_ucoco_384.onnx": (
        "https://huggingface.co/fashn-ai/DWPose/resolve/548b5df25b84d9f4aac0611dfa1c2a7a12f15571/dw-ll_ucoco_384.onnx",
        134399116, "724f4ff2439ed61afb86fb8a1951ec39c6220682803b4a8bd4f598cd913b1843"),
}
SOURCE = "https://raw.githubusercontent.com/fashn-AI/fashn-vton-1.5/194a30deb69ebf9acc445a13a8695a0d85aa16ea/"
CODE = {
    "LICENSE": (10835, "430abde5fab4be2da86ffcd6eb86892a01f94007c2e87ce4bb266fafbaa6f5ea"),
    "src/fashn_vton/__init__.py": (229, "75131057d8cce7023bdd321093036bcd3c4b885b9050d90b72973c6079d5f92a"),
    "src/fashn_vton/dwpose/__init__.py": (505, "8f3f76ce5c6d5b3792bd373696aad8d1b6559b8d0a9c0091bcb4d049fcd3ef40"),
    "src/fashn_vton/dwpose/dwpose.py": (4655, "756217b7094f7316e643274b63976c5735b1edebd11df62624be1e4594c4f335"),
    "src/fashn_vton/dwpose/onnxdet.py": (4400, "0caa04ef1c80a951219c720727dcac5b9c013a2df3e70b4eb90359910a30e92f"),
    "src/fashn_vton/dwpose/onnxpose.py": (11453, "1ba2cb45fe1027a885a47c7860b461f073478e82a25beafe3f248e73eb9ec175"),
    "src/fashn_vton/dwpose/utils.py": (7106, "c2d473508a32fe50550e480561723263f870e78c8626fa8c91f356cb1d8b3375"),
    "src/fashn_vton/dwpose/wholebody.py": (2029, "650bc6337f1ddfda759ce2d204e9a664a38f8809070c5cb256a96fa810da3980"),
    "src/fashn_vton/pipeline.py": (12773, "7744d4d98b3e1e4a1c157472f73a22999b329d99775c6197ba6b0ca94ea2e95c"),
    "src/fashn_vton/preprocessing/__init__.py": (598, "69afe274f242f6b6b336c1c80141c0a1048ebb4ad427cfad2bd50a514507ae95"),
    "src/fashn_vton/preprocessing/agnostic.py": (7520, "933b8ccdfb188c7e2f2fa7f7f31cce0d3457c56458c0ada2d9ad334bd5a2b4c8"),
    "src/fashn_vton/preprocessing/masks.py": (5109, "59edb90f0f7d8808dfb31531eb285364cc08d4dbd50baec33072fd90519120cc"),
    "src/fashn_vton/preprocessing/transforms.py": (7828, "fa8ae13311bb11d0957696f3c8e6e2fef2ce2ae8710abbea27560474a388a9f6"),
    "src/fashn_vton/tryon_mmdit.py": (20861, "a8b491192a73a58725348bca3a910d77108bad7f4b330da9f4251f5bc02e9cd9"),
    "src/fashn_vton/utils/__init__.py": (1008, "8c86bf2273b99b9a37b8b2e6501b8c2ee81a46e34488e16de057b445c839e602"),
    "src/fashn_vton/utils/checkpoint.py": (1486, "9a0666d183cb216dc40edf4d2b20ebabcab9d59d94b78ccb348d3c8ff72dec7b"),
    "src/fashn_vton/utils/common.py": (884, "7b086724af95e3bf8fa6cb985ffba735d4a3c45b4f65a67931a24a2773db2369"),
    "src/fashn_vton/utils/keypoints.py": (520, "f81a392de54d05b6fa094a439e97d7126c8d1bc8b4280b2d6ffd004712783db1"),
    "src/fashn_vton/utils/logger.py": (1559, "2097412c961ffa8c5dd062ee75361cc30cc87cb229c24b8dc7e18159e8795cfa"),
    "src/fashn_vton/utils/sampling.py": (1286, "106d93eb07880368b0b01f47bbbee9be089ece8309a3a5b676025d42e3492d8d"),
    "src/fashn_vton/utils/tensor.py": (2042, "bd4bd36fecede63156789215dd7c3abc01ce4507359f789d982a8e20f99bd05d"),
}
PACKAGES = 202_600_000   # what pip downloads
SIZE = PYTHON[1] + PACKAGES + sum(size for _, size, _ in WEIGHTS.values())
DISK = 6_000_000_000     # free space to ask for: the finished copy is about 3.3 GB
REQUIREMENTS = Path(__file__).with_name("requirements-wardrobe-finish.txt")
WORKER = Path(__file__).with_name("wardrobe_finish_worker.py")


def python() -> Path:
    return HOME / "python" / "bin" / "python3"


def ready() -> bool:
    try:
        return (HOME / "ready").read_text(encoding="utf-8") == VERSION and python().exists()
    except OSError:
        return False


def write_json(path: Path, value: dict) -> None:
    tmp = path.with_name(path.name + ".new")
    tmp.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


class Progress:
    def __init__(self):
        self.base = 0

    def show(self, done: int = 0, **more) -> None:
        write_json(HOME / "setup.json", {"step": "download", "done": self.base + done, "total": SIZE, "error": "", **more})


def fetch(url: str, size: int, digest: str, dest: Path, progress: Progress | None = None) -> None:
    """Download to dest. A cut-off download continues from its .part file."""
    if dest.is_file() and dest.stat().st_size == size and _digest(dest) == digest:
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    have = part.stat().st_size if part.is_file() else 0
    if have > size:
        part.unlink()
        have = 0
    if have < size:
        request = urllib.request.Request(url, headers={"User-Agent": "DayShirube", **({"Range": f"bytes={have}-"} if have else {})})
        try:
            with urllib.request.urlopen(request, timeout=60) as answer:
                if have and answer.status != 206:
                    have = 0
                with part.open("ab" if have else "wb") as out:
                    shown = have
                    while chunk := answer.read(1 << 20):
                        have += len(chunk)
                        if have > size:
                            break
                        out.write(chunk)
                        if progress and have - shown >= 8 << 20:
                            progress.show(shown := have)
        except (urllib.error.URLError, ConnectionError, TimeoutError) as ex:
            raise ValueError("配布元につながりませんでした。ネットの接続を確かめて、もう一度準備してください") from ex
    if have < size:
        raise ValueError("取り寄せが途中で切れました。もう一度準備すると、続きから取り寄せます")
    if _digest(part) != digest:
        part.unlink()
        raise ValueError("取り寄せたファイルが公開されているものと一致しません。もう一度準備してください")
    part.replace(dest)


def _digest(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() if hasattr(hashlib, "file_digest") else hashlib.sha256(f.read()).hexdigest()


def _install_python() -> None:
    archive = HOME / "python.tar.gz"
    fetch(*PYTHON, archive)
    new = HOME / "python.new"
    shutil.rmtree(new, ignore_errors=True)
    with tarfile.open(archive, "r:gz") as tar:   # the archive holds one folder, python/
        tar.extractall(new, filter="data")
    shutil.rmtree(HOME / "python", ignore_errors=True)
    (new / "python").rename(HOME / "python")
    new.rmdir()
    archive.unlink()


def _run(args: list[str], message: str, timeout: int) -> None:
    done = subprocess.run([str(python()), "-I", *args], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=timeout)
    if done.returncode:
        print(done.stdout[-3000:], done.stderr[-3000:], file=sys.stderr)
        raise ValueError(message)


def install() -> None:
    HOME.mkdir(parents=True, exist_ok=True)
    (HOME / "ready").unlink(missing_ok=True)
    progress = Progress()
    progress.show()
    if shutil.disk_usage(HOME).free < DISK:
        raise ValueError("空き容量が足りません。6GB ほど空けてから、もう一度準備してください")
    _install_python()
    progress.base += PYTHON[1]
    progress.show(step="packages")
    _run(["-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--no-cache-dir", "--no-deps", "--require-hashes",
          "--only-binary", ":all:", *os.environ.get("DAYSHIRUBE_PIP_ARGS", "").split(), "-r", str(REQUIREMENTS)],
         "計算に使う部品を入れられませんでした。ネットの接続を確かめて、もう一度準備してください", 1800)
    progress.base += PACKAGES
    for name, (size, digest) in CODE.items():
        fetch(SOURCE + name, size, digest, HOME / "fashn" / name)
    for name, (url, size, digest) in WEIGHTS.items():
        progress.show()
        fetch(url, size, digest, HOME / name, progress)
        progress.base += size
    progress.show(step="check")
    _run([str(WORKER), "--check", str(HOME)], "この Mac では動かせませんでした。macOS を新しくすると直ることがあります", 300)
    (HOME / "ready").write_text(VERSION, encoding="utf-8")
    progress.show(step="done")


if __name__ == "__main__":
    try:
        install()
    except Exception as ex:   # the screen shows it
        print(repr(ex), file=sys.stderr)
        known = isinstance(ex, ValueError)
        write_json(HOME / "setup.json", {"step": "error", "done": 0, "total": SIZE,
                                         "error": str(ex) if known else "準備の途中で止まりました。もう一度お試しください"})
        raise SystemExit(1)
