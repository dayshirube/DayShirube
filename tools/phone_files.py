"""Per-turn phone deliveries. Never resolve paths from client input or chat text."""
from __future__ import annotations

import base64
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import unicodedata
import uuid
import zipfile

MAX_BYTES = 8 * 1024 * 1024
MAX_FILES = 8
TEXT_LIMIT = 20000
OFFICE = {".docx", ".pptx", ".xlsx"}
SUPPORTED = OFFICE | {".pdf", ".txt", ".md", ".csv", ".png", ".jpg", ".jpeg", ".webp", ".gif"}


def _stamp(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def _plain(info):
    return (stat.S_ISREG(info.st_mode) and info.st_nlink == 1
            and not (getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT))


def _preview(ext, data):
    """Parse only a private copy of the verified bytes. Preview errors never block a download."""
    if ext not in OFFICE and ext != ".pdf":
        return {}
    try:
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / ("result" + ext)
            src.write_bytes(data)
            if ext in OFFICE:
                import chat_files
                with zipfile.ZipFile(src) as z:
                    if (len(z.infolist()) > 1500 or sum(i.file_size for i in z.infolist()) > 16 * 1024**2
                            or any(i.filename.lower().endswith("vbaproject.bin") for i in z.infolist())):
                        return {}
                text = chat_files.extract_text(src)
            else:
                out = Path(tmp) / "page.jpg"
                if sys.platform == "darwin":
                    cmd = ["/usr/bin/sips", "-s", "format", "jpeg", "-Z", "1280", str(src), "--out", str(out)]
                elif shutil.which("pdftoppm"):
                    cmd = ["pdftoppm", "-singlefile", "-scale-to", "1280", "-jpeg", str(src), str(out.with_suffix(""))]
                else:
                    cmd = None
                if cmd:
                    subprocess.run(cmd, timeout=12, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                    if out.is_file() and out.stat().st_size <= 1024**2:
                        return {"cover": base64.b64encode(out.read_bytes()).decode("ascii")}
                import doc_text
                text = doc_text.extract(src)
            if text and text.strip():
                return {"excerpt": text[:TEXT_LIMIT]}
    except Exception:
        # Unsupported, encrypted or malformed documents are download-only.
        pass
    return {}


class Delivery:
    def __init__(self, root):
        self.root = Path(root).resolve()
        self.folder = self.root / "data" / "chat_logs" / "outputs" / uuid.uuid4().hex
        self.entries = None
        self.lock = threading.Lock()

    def guidance(self):
        return (f"今回のスマホ依頼の成果物専用フォルダは {self.folder} です。"
                "本人に渡すファイルを作成した場合のみ、このフォルダを作り、直下に完成版のコピーを保存してください。"
                "入力資料、秘密情報、途中のファイル、リンクは入れないでください。以前の依頼の出力先は使いません。"
                "対象は PDF、DOCX、XLSX、PPTX、TXT、MD、CSV、PNG、JPEG、GIF、WebP。最大8件、各8MiB。"
                "スマホの依頼詳細に表示されるので、返答にはこのフォルダのパスを書かずファイル名を示してください。")

    def _check_folder(self):
        # Reject symlinks and Windows junctions even within the workspace.
        current = self.root
        for part in self.folder.relative_to(self.root).parts:
            current = current / part
            info = current.lstat()
            if (not stat.S_ISDIR(info.st_mode)
                    or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
                raise ValueError("invalid delivery folder")

    def manifest(self):
        with self.lock:
            if self.entries is None:
                entries = {}
                try:
                    self._check_folder()
                    for path in sorted(self.folder.iterdir()):
                        if (path.name.startswith((".", "~", " ")) or len(path.name) > 180
                                or path.suffix.lower() not in SUPPORTED or any(
                                    c in "\\:" or unicodedata.category(c) in {"Cc", "Cf", "Cs"} for c in path.name)):
                            continue
                        info = path.lstat()
                        if not _plain(info) or not 0 < info.st_size <= MAX_BYTES:
                            continue
                        entries[uuid.uuid4().hex] = (path, _stamp(info))
                        if len(entries) == MAX_FILES:
                            break
                except (ValueError, OSError):
                    pass
                self.entries = entries
            return [{"id": key, "name": path.name, "size": stamp[2]}
                    for key, (path, stamp) in self.entries.items()]

    def fetch(self, file_id):
        with self.lock:
            saved = (self.entries or {}).get(file_id)
        if not saved:
            return {"error": "ai_file_missing"}
        path, expected = saved
        try:
            self._check_folder()
            info = path.lstat()
            if not _plain(info) or _stamp(info) != expected:
                raise ValueError("changed file")
            flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0)
            with os.fdopen(os.open(path, flags), "rb") as stream:
                if _stamp(os.fstat(stream.fileno())) != expected:
                    raise ValueError("changed file")
                data = stream.read(MAX_BYTES + 1)
                if len(data) != expected[2] or _stamp(os.fstat(stream.fileno())) != expected:
                    raise ValueError("changed file")
        except (ValueError, OSError):
            return {"error": "ai_file_missing"}
        return {"id": file_id, "data": base64.b64encode(data).decode("ascii"),
                **_preview(path.suffix.lower(), data)}
