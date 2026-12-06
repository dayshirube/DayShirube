"""資料整理パックで扱える場所、読み取り専用の棚卸と移動前のリンク確認。"""
from __future__ import annotations

import datetime as dt
import hashlib
import os
import re
import zipfile
from dataclasses import dataclass
from itertools import chain
from pathlib import Path
from unicodedata import normalize
from urllib.parse import unquote, urlsplit
from xml.etree.ElementTree import ParseError

from codenotes import SKIP_DIRS, is_secret

MARKDOWN = {".md", ".markdown"}
DOCUMENTS = MARKDOWN | {".pdf", ".docx", ".xlsx", ".pptx"}
ORIGINALS = {"refs", "minutes", "archive"}
NON_DOCUMENT_DIRS = {"src", "tests", "tools", "app", "packs", "extensions", "skills", "data", "template"}
MAX_TEXT = 2_000_000
MAX_SCAN = 3000
UPDATED = re.compile(r"(?im)^\s*>?\s*(?:最終更新(?:日)?|更新日|last updated|updated)\s*[:：]\s*['\"]?(\d{4}-\d{2}-\d{2})")
VAGUE_NAME = re.compile(r"無題|名称未設定|最新版|コピー|untitled|(?:^|[-_ (])(?:copy|final)(?:$|[-_ )\d])", re.I)
# Markdown のインライン・参照定義と、HTML の href / src。
LINK = re.compile(r"""(?:\]\(\s*|^\s*\[[^\]\n]+\]:\s*)(?:<([^>\n]+)>|((?:\\.|\([^()\s]*\)|[^\s()\\])+))|(?:href|src)\s*=\s*["']([^"']+)["']""", re.M | re.I)
WIKI_LINK = re.compile(r"\[\[([^\]#|]+)(?:[#|][^\]]*)?\]\]")


def _name(value):
    # 大文字小文字や日本語の合成文字を同一視するディスクでも、登録した保護範囲を共有する。
    return normalize("NFC", str(value)).casefold()


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(262144), b""):
            h.update(chunk)
    return h.hexdigest()


def relative(raw: str) -> Path:
    if not isinstance(raw, str) or len(raw) > 1000 or re.search(r'[\\:<>"|?*\x00-\x1f]', raw):
        raise ValueError("資料はフォルダ内の相対パスで指定してください")
    if any(not part or part.startswith((".", "~$", "_bak")) or part.endswith((" ", ".")) for part in raw.split("/")):
        raise ValueError("隠し項目やフォルダの外は指定できません")
    return Path(raw)


@dataclass
class Library:
    root: Path
    name: str
    inside_docs: bool
    protected: set[str]
    excluded: set[str]
    entries: set[str]

    @property
    def key(self):
        return "workspace" if self.inside_docs else hashlib.sha256(os.fsencode(self.root)).hexdigest()[:16]

    def blocked_dir(self, path: Path, *, references=False, layout=False):
        project_code = not self.inside_docs and path.parent == self.root and _name(path.name) in NON_DOCUMENT_DIRS
        return (path.name.startswith((".", "_bak")) or _name(path.name) in self.excluded
                or _name(path.relative_to(self.root)) in self.excluded or is_secret(path) or path.is_symlink()
                or (path / ".git").exists()
                or (not references and ((project_code and not layout) or _name(path) in self.protected)))

    def resolve(self, raw: str, *, destination=False, missing_ok=False) -> Path:
        rel = relative(raw)
        path = self.root / rel
        reserved = _name(rel.parts[0]) in ORIGINALS
        if (path.suffix.lower() not in DOCUMENTS or path.name.lower() in self.entries or is_secret(path)
                or _name(path) in self.protected or (reserved and not destination)):
            raise ValueError("入口・原本・保護された項目、または対象外の形式です")
        if destination and not self.inside_docs and (len(rel.parts) < 2 or rel.parts[0] not in {"docs", "refs", "archive"}):
            raise ValueError("移動先は docs/、refs/、archive/ の下から選んでください")
        if destination and self.inside_docs and _name(rel.parts[0]) == "minutes":
            raise ValueError("議事録の原本フォルダは対象外です")
        return self.checked_file(rel, missing_ok=destination or missing_ok)

    def checked_file(self, rel: Path, *, missing_ok=False, layout=False):
        path = self.root / rel
        parent = self.root
        for part in rel.parts[:-1]:
            parent = parent / part
            if self.blocked_dir(parent, layout=layout) or (parent.exists() and not parent.is_dir()):
                raise ValueError("この場所は資料整理の対象外です")
        if path.is_symlink() or path.resolve() != path or (not missing_ok and not path.is_file()):
            raise ValueError("資料が移動されたか、リンクまたは対象外の場所です")
        return path

    def walk(self, *, references=False, onerror=None):
        for folder, dirs, files in os.walk(self.root, onerror=onerror):
            base = Path(folder)
            dirs[:] = sorted(d for d in dirs if not self.blocked_dir(base / d, references=references)
                             and (references or base != self.root or _name(d) not in ORIGINALS))
            for name in sorted(files):
                if not name.startswith((".", "~$", "_bak")) and not is_secret(base / name):
                    yield base / name


def libraries(workspace, registrations, entries):
    """親の read_only、資料庫、固定パスは内側の別登録からも書けない。"""
    ws = workspace.resolve()
    records = [(Path(f["path"]).expanduser().resolve(), f) for f in registrations if f.get("path")]
    libraries_by_id = {}
    sources = [(ws / "data" / "docs", {"name": "ワークスペースの資料"})] + records
    for root, record in sources:
        if root == ws or not root.is_dir() or root.resolve() != root:
            continue
        protected, excluded = set(), set(SKIP_DIRS)
        for base, settings in records:
            if settings.get("role") in {"資料", "docs"}:
                protected.add(base)
            for item in [*(settings.get("read_only") or []), *(settings.get("allow") or [])]:
                protected.add(base / item)
            if root.is_relative_to(base):
                excludes = set(settings.get("exclude") or [])
                excluded.update(excludes)
                protected.update(base / item for item in excludes)
                if {_name(item) for item in excludes}.intersection(_name(p) for p in root.relative_to(base).parts):
                    protected.add(root)
            if base != root and base.is_relative_to(root):
                protected.add(base)
        protected = {_name(p) for p in protected}
        if any(_name(ancestor) in protected for ancestor in (root, *root.parents)):
            continue
        if root != ws / "data" / "docs" and root.is_relative_to(ws):
            continue
        lib = Library(root, record.get("name") or root.name, root == ws / "data" / "docs",
                      protected, {_name(d) for d in excluded}, {e.lower() for e in entries})
        libraries_by_id[lib.key] = lib
    return libraries_by_id


def _reading_hint(head):
    """候補一覧に出す、原文で確認できた連続した重複。コード・引用・表は除く。"""
    previous = None
    fence = ""
    for line_no, raw in enumerate(head.splitlines(), 1):
        line = raw.strip()
        marker = re.match(r"^(\x60{3,}|~{3,})", line)
        if marker:
            if not fence:
                fence = marker[1]
            elif marker[1].startswith(fence):
                fence = ""
            previous = None
            continue
        if not line:
            continue
        if (fence or raw.startswith(("    ", "\t")) or line.startswith(("#", ">", "|", "-", "*", "!", "<"))
                or re.match(r"^\d+[.)]\s", line)):
            previous = None
            continue
        for sentence in re.split(r"(?<=[。！？])|(?<=[.!?])\s+", line):
            sentence = sentence.strip()
            if not sentence:
                continue
            if previous and previous[0] == sentence and 6 <= len(sentence) <= 240:
                return {"quote": sentence, "line": previous[1], "end_line": line_no}
            previous = (sentence, line_no)
    return None


def metadata(lib, path, *, reading_hints=False):
    stat = path.stat()
    date = dt.date.fromtimestamp(stat.st_mtime)
    title, stamp, check = path.stem, "file", False
    hint = None
    if path.suffix.lower() in MARKDOWN:
        with path.open("rb") as file:
            head = file.read(8192).decode("utf-8-sig", errors="replace")
        heading = re.search(r"(?m)^#\s+(.+)$", head)
        if heading:
            title = heading.group(1).strip()[:140]
        match = UPDATED.search(head)
        if match:
            try:
                date = dt.date.fromisoformat(match[1])
                stamp = "document"
            except ValueError:
                pass
        check = "要確認" in head
        if reading_hints:
            hint = _reading_hint(head)
    return {"path": path.relative_to(lib.root).as_posix(), "title": title, "date": date.isoformat(),
            "date_from": stamp, "bytes": stat.st_size, "marked": check, **({"hint": hint} if hint else {})}


def scan(lib, days, reviewed, offset=0, limit=60, *, all_documents=False, pending_paths=()):
    if not 1 <= days <= 3650 or not 0 <= offset or not 1 <= limit <= 200:
        raise ValueError("見直し日数または表示件数が範囲外です")
    cutoff = (dt.date.today() - dt.timedelta(days=days)).isoformat()
    rows, errors = [], []
    total, candidates, truncated = 0, 0, False
    for path in lib.walk(onerror=errors.append):
        if path.suffix.lower() not in DOCUMENTS or path.name.lower() in lib.entries or _name(path) in lib.protected or path.is_symlink():
            continue
        if total >= MAX_SCAN:
            truncated = True
            break
        try:
            rel = path.relative_to(lib.root)
            lib.resolve(rel.as_posix())
            item = metadata(lib, path, reading_hints=all_documents)
            flags = []
            if (lib.inside_docs and len(rel.parts) == 1) or (not lib.inside_docs and rel.parts[0] != "docs"):
                flags.append("place")
            if VAGUE_NAME.search(path.stem):
                flags.append("name")
            if item["date"] <= cutoff or item["marked"]:
                seen = reviewed.get(item["path"])
                if not (seen and seen["checked"] > cutoff and digest(path) == seen["revision"]):
                    flags.append("marked" if item["marked"] else "age")
            if flags:
                candidates += 1
            if flags or all_documents:
                rows.append({**item, "flags": flags})
            total += 1
        except (OSError, ValueError) as error:
            errors.append(error)
    rows.sort(key=lambda item: (item["path"] not in pending_paths, not bool(item.get("hint")),
                                -len(item["flags"]), item["date"], item["path"]))
    return {"total": total, "candidates": candidates, "listed": len(rows), "items": rows[offset:offset + limit],
            "offset": offset, "truncated": truncated, "unreadable": len(errors)}


def inspect(lib, raw):
    path = lib.resolve(raw)
    item = metadata(lib, path)
    item["revision"] = digest(path)
    if path.suffix.lower() in MARKDOWN:
        with path.open("rb") as f:
            item["excerpt"] = f.read(12000).decode("utf-8-sig", errors="replace")
    elif path.suffix.lower() in {".docx", ".xlsx", ".pptx"} and item["bytes"] <= 30_000_000:
        from chat_files import extract_text
        try:
            with zipfile.ZipFile(path) as z:
                xml_bytes = sum(i.file_size for i in z.infolist() if i.filename.endswith((".xml", ".rels")))
            if xml_bytes <= 12_000_000:
                item["excerpt"] = (extract_text(path) or "")[:12000]
        except (zipfile.BadZipFile, ParseError, KeyError, IndexError, ValueError, RuntimeError):
            pass  # 文字を抽出できなかった資料も場所・版を返し、AI が原本を開いて確認できる。
    return item


def _targets(text):
    for match in LINK.finditer(text):
        target = next(value for value in match.groups() if value is not None)
        yield re.sub(r"\\([() ])", r"\1", target)
    for match in WIKI_LINK.finditer(text):
        yield match[1]


def _local_target(target):
    if not target or target.startswith(("#", "//")):
        return ""
    try:
        parts = urlsplit(target)
    except ValueError:
        return ""
    return unquote(parts.path) if parts.scheme in {"", "file"} else ""


def check_move_links(lib, ws, source, dest):
    """リンクの同時書き換えは行わない。確認範囲で移動により切れる参照を見つけたら保留する。"""
    if source.suffix.lower() in MARKDOWN:
        if source.stat().st_size > MAX_TEXT:
            raise ValueError("相対リンクを確認するには Markdown が大きすぎます")
        body = source.read_text(encoding="utf-8-sig")
        for target in _targets(body):
            local = _local_target(target)
            if not local:
                continue
            current = (source.parent / local).resolve()
            if _name(current) == _name(source) or _name(current) != _name((dest.parent / local).resolve()):
                raise ValueError(f"本文の相対リンクを先に確認してください（{target}）")

    def failed(error):
        raise ValueError("参照元を読み取れません。フォルダのアクセス権を確認してください") from error

    indexes = [*(ws / "data" / "projects").glob("*.yaml"), *(ws / "data" / "pack-reports").glob("*.json")]
    used = 0
    for path in chain(lib.walk(references=True, onerror=failed), indexes):
        if path == source or path.is_symlink() or path.suffix.lower() not in MARKDOWN | {".html", ".htm", ".yaml", ".yml", ".json"}:
            continue
        # コードの依存ロックの巨大な JSON やユーザーの非公開記録は対象に含めない。
        if path.name in {"package-lock.json", "composer.lock"} or is_secret(path) or not path.is_file():
            continue
        if path.stat().st_size > MAX_TEXT or used > 64_000_000:
            raise ValueError(f"参照を確認する範囲が大きすぎます（{path.name}）。対象フォルダを小さくしてください")
        text = path.read_text(encoding="utf-8", errors="replace")
        used += len(text)
        folded = _name(unquote(text))
        if _name(source.name) not in folded and _name(source.stem) not in folded:
            continue
        linked = _name(source) in folded or any(
            local and _name((path.parent / local).resolve()) == _name(source)
            for local in map(_local_target, _targets(text))
        )
        if not linked and path in indexes:
            rel = source.relative_to(lib.root).as_posix()
            linked = _name(rel) in folded
        if linked or any(_name(Path(m[1]).name) in {_name(source.name), _name(source.stem)} for m in WIKI_LINK.finditer(text)):
            label = path.relative_to(lib.root) if path.is_relative_to(lib.root) else path.relative_to(ws)
            raise ValueError(f"参照元があります。リンクの移行を先に確認してください（{label}）")
