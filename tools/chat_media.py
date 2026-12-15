"""Tool images that can be displayed in the Bridge conversation."""
from __future__ import annotations

import base64
import hashlib
import os
from pathlib import Path
import re
import stat
import tempfile
from urllib.parse import quote, unquote


MAX_IMAGE_BYTES = 10 * 1024 * 1024
IMAGE_FORMATS = {
    "image/png": (".png", lambda b: b.startswith(b"\x89PNG\r\n\x1a\n")),
    "image/jpeg": (".jpg", lambda b: b.startswith(b"\xff\xd8\xff")),
    "image/gif": (".gif", lambda b: b.startswith((b"GIF87a", b"GIF89a"))),
    "image/webp": (".webp", lambda b: b.startswith(b"RIFF") and b[8:12] == b"WEBP"),
}
PREVIEW_SUFFIXES = {suffix for suffix, _ in IMAGE_FORMATS.values()} | {".jpeg"}
VIDEO_MIME = {".mp4": "video/mp4", ".webm": "video/webm", ".m4v": "video/mp4", ".mov": "video/quicktime"}
SHARED_TEMP_DIR = Path("/tmp")
# コード例に書かれたパスはそのままにし、本文の Markdown 画像だけを見る。
REPLY_IMAGE = re.compile(
    r"(?ms)^[ \t]{0,3}(?P<fence>`{3,}|~{3,})[^\n]*\n.*?(?:^[ \t]{0,3}(?P=fence)[`~]*[ \t]*(?=\n|$)|\Z)"
    r"|(?<!`)(?P<ticks>`+)(?!`).*?(?<!`)(?P=ticks)(?!`)"
    r"|(?<!\\)!\[(?:\\.|[^\]\\\n])*\]\([ \t]*(?P<target></[^>\r\n]+>|/[^\s<>)]*)"
    r"""(?=[ \t]*(?:["'][^\r\n]*?["'][ \t]*)?\))"""
)


def workspace_preview_path(raw: str, generated_dir: Path, extensions=PREVIEW_SUFFIXES) -> Path | None:
    """チャットにはワークスペースの .bridge 直下の画像・動画も表示する。"""
    path = Path(raw).resolve()
    if (path.parent == generated_dir.resolve() and path.suffix.lower() in extensions
            and not path.name.startswith(".") and ".private." not in path.name and path.is_file()):
        return path
    return None


def video_range(header: str, size: int) -> tuple[int, int] | None:
    """単一の byte range を両端を含む範囲にする。範囲の外なら ValueError。"""
    match = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", header)
    if not match or not any(match.groups()):
        return None
    start, end = match.groups()
    first = int(start) if start else max(0, size - int(end))
    last = min(int(end), size - 1) if start and end else size - 1
    if first > last:
        raise ValueError("range not satisfiable")
    return first, last


def _write_image(path: Path, body: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    tmp_path = Path(tmp.name)
    try:
        with tmp:
            tmp.write(body)
        os.replace(tmp_path, path)
    finally:
        tmp_path.unlink(missing_ok=True)


def _keep_temporary_image(source: Path, directory: Path, key: str, roots: tuple[Path, ...]) -> Path | None:
    suffix = source.suffix.lower()
    if suffix not in PREVIEW_SUFFIXES:
        return None
    # 同じ一時ファイル名を再利用しても、前の発言は保存時の画像を表示する。
    digest = hashlib.sha256(f"{key}\0{source}".encode()).hexdigest()
    saved = directory / f"reply-{digest}{suffix}"
    if saved.is_file():
        return saved
    path = source.resolve()
    if directory.resolve() in path.parents:
        return None
    root = next((root for root in roots if root in path.parents), None)
    if root is None or any(p.startswith(".") or ".private." in p for p in path.relative_to(root).parts):
        return None
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    with os.fdopen(os.open(path, flags), "rb") as file:
        info = os.fstat(file.fileno())
        if (not stat.S_ISREG(info.st_mode) or info.st_size > MAX_IMAGE_BYTES
                or (hasattr(os, "getuid") and info.st_uid != os.getuid())):
            return None
        body = file.read(MAX_IMAGE_BYTES + 1)
    signature = next(check for ext, check in IMAGE_FORMATS.values() if ext == (".jpg" if suffix == ".jpeg" else suffix))
    if len(body) > MAX_IMAGE_BYTES or not signature(body):
        return None
    _write_image(saved, body)
    return saved


def keep_reply_images(text: str, directory: Path, key: str) -> str:
    """返事に貼られた一時画像を、同じ発言を開き直したときも読めるようにする。"""
    if "![" not in text:
        return text
    roots = (Path(tempfile.gettempdir()).resolve(), SHARED_TEMP_DIR.resolve())
    # The standard image directory identifies the workspace. Generated images
    # below .bridge need the same durable snapshot as temporary images.
    if directory.name == "images" and directory.parent.name == "chat_logs" and directory.parent.parent.name == "data":
        roots = ((directory.parent.parent.parent / ".bridge").resolve(),) + roots

    def replace(match: re.Match) -> str:
        target = match["target"]
        if not target:
            return match[0]
        raw = unquote(target.removeprefix("<").removesuffix(">"))
        if not raw.startswith("/") or raw.startswith("//"):
            return match[0]
        try:
            saved = _keep_temporary_image(Path(raw), directory, key, roots)
        except (OSError, RuntimeError, ValueError):
            saved = None
        if saved is None:
            return match[0]
        return match[0].removesuffix(target) + f"<{quote(saved.as_posix())}>"

    return REPLY_IMAGE.sub(replace, text)


def tool_image_paths(content, directory: Path, key: str, *, save: bool = True) -> list[str]:
    if not isinstance(content, list):
        return []
    paths = []
    for block in content:
        if not isinstance(block, dict) or block.get("type") != "image":
            continue
        source = block.get("source", block)
        if not isinstance(source, dict):
            continue
        mime = source.get("media_type") or source.get("mimeType")
        data = source.get("data")
        if not isinstance(mime, str) or mime not in IMAGE_FORMATS or not isinstance(data, str):
            continue
        if len(data) > 4 * ((MAX_IMAGE_BYTES + 2) // 3):
            continue
        try:
            body = base64.b64decode(data, validate=True)
        except ValueError:
            continue
        suffix, matches = IMAGE_FORMATS[mime]
        if len(body) > MAX_IMAGE_BYTES or not matches(body):
            continue
        digest = hashlib.sha256(key.encode() + b"\0")
        digest.update(body)
        path = directory / (digest.hexdigest() + suffix)
        try:
            if save and not path.is_file():
                _write_image(path, body)
            if path.is_file() and str(path) not in paths:
                paths.append(str(path))
        except OSError:
            continue
        if len(paths) >= 5:
            break
    return paths


def claude_tool_results(message: dict):
    content = message.get("content")
    if isinstance(content, list):
        yield from (block for block in content if isinstance(block, dict) and block.get("type") == "tool_result")
