"""共通の画像変換。Mac は sips、Windows の WSL と Linux は ImageMagick を使う。"""
from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

INSTALL = ("Windows 版 ImageMagick を入れ、magick.exe を PATH に追加してください"
           if sys.platform == "win32" else
           "WSL（Ubuntu）では sudo apt install imagemagick libheif-plugin-libde265 で変換用の部品を追加できます")
HEIF_BRANDS = {b"heic", b"heix", b"heim", b"heis", b"hevc", b"hevx", b"mif1", b"msf1"}


def is_heif(head: bytes) -> bool:
    if len(head) < 16 or head[4:8] != b"ftyp":
        return False
    end = min(int.from_bytes(head[:4], "big"), len(head), 256)
    return head[8:12] in HEIF_BRANDS or any(head[i:i + 4] in HEIF_BRANDS for i in range(16, end, 4))


def _input_format(source: Path) -> str:
    # 読み込む画像形式を限定する。画像と称した PDF・SVG や ImageMagick の疑似画像は開かない。
    with source.open("rb") as f:
        head = f.read(256)
    if is_heif(head):
        return "HEIC"
    if head[4:8] == b"ftyp" and head[8:12] in (b"avif", b"avis"):
        return "AVIF"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "WEBP"
    for magic, fmt in (
        (b"\xff\xd8\xff", "JPEG"), (b"\x89PNG\r\n\x1a\n", "PNG"), (b"GIF8", "GIF"),
        (b"BM", "BMP"), (b"II*\x00", "TIFF"), (b"MM\x00*", "TIFF"),
    ):
        if head.startswith(magic):
            return fmt
    raise ValueError("対応している画像形式ではありません")


def _magick() -> str | None:
    # Windows の convert.exe はディスク用の別のコマンド。
    return shutil.which("magick") or (shutil.which("convert") if sys.platform != "win32" else None)


def available() -> bool:
    return bool((sys.platform == "darwin" and shutil.which("sips")) or _magick())


def resize(source: Path, fmt: str, edge: int, quality: int = 85, *, keep_metadata: bool = False) -> bytes:
    """向きを整え、長辺を edge 以下にした JPEG または PNG を返す。"""
    sips = shutil.which("sips") if sys.platform == "darwin" else None
    with tempfile.TemporaryDirectory(prefix="bridge-image-") as tmp:
        directory = Path(tmp)
        target = directory / f"out.{fmt}"
        if sips:
            opts = ["-s", "formatOptions", str(quality)] if fmt == "jpeg" else []
            cmd = [sips, "-s", "format", fmt, *opts, "-Z", str(edge), str(source.resolve()), "--out", str(target)]
        else:
            magick = _magick()
            if not magick:
                raise ValueError(f"画像を変換できる部品がありません。{INSTALL}")
            input_format = _input_format(source)
            shutil.copyfile(source, directory / "source")
            flatten = ["-background", "white", "-alpha", "remove"] if fmt == "jpeg" else []
            metadata = [] if keep_metadata else ["-strip"]
            # ファイル名を固定し、アニメーションや複数ページの画像は先頭の1枚だけを使う。
            cmd = [magick, "-limit", "width", "20000", "-limit", "height", "20000",
                   "-limit", "memory", "128MiB", "-limit", "map", "256MiB", "-limit", "disk", "256MiB",
                   f"{input_format}:source[0]", "-auto-orient", "-resize", f"{edge}x{edge}>",
                   *flatten, *metadata, "-quality", str(quality), target.name]
        try:
            subprocess.run(cmd, cwd=directory, capture_output=True, timeout=60, check=True)
            body = target.read_bytes()
        except (OSError, subprocess.SubprocessError) as exc:
            raise ValueError("画像を変換できませんでした") from exc
    magic = b"\xff\xd8\xff" if fmt == "jpeg" else b"\x89PNG\r\n\x1a\n"
    if not body.startswith(magic):
        raise ValueError("画像を変換できませんでした")
    return body
