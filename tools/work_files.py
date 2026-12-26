"""Workspace documents for accepted ideas. The model never selects a destination."""
from __future__ import annotations

from dataclasses import dataclass
from difflib import SequenceMatcher
import hashlib
import os
from pathlib import Path
import re
import tempfile
import time
from typing import Callable

import autonomy as core
import codenotes
import work_office as office
import work_media as media

INVALID = "編集できる資料を選ぶか、新しいファイル名を指定してください。"
CHANGED = "資料が変わりました。読み直すか、別名で保存してください。"
UNSAFE = "秘密・リンク・HTMLを含まない8,000文字以内のUTF-8の資料を選んでください。"
SOURCE_LIMIT = 5
SOURCE_ERROR = "参照資料は重複のない、本文のある資料を5件まで選んでください。"
LIMIT = 8000
EXTENSIONS = {".md", ".markdown", ".txt", *office.FORMATS}


def format_name(path):
    ext = Path(path).suffix.lower()
    if ext in media.FORMATS:
        return media.FORMATS[ext]
    return office.FORMATS.get(ext, "text" if ext == ".txt" else "Markdown")


def source_payload(sources):
    return [dict(number=i, format=format_name(src["file"]["path"]), text=src["original"])
            for i, src in enumerate(sources, 1)]


def active_content(text):
    return re.search(r"<[!/?a-zA-Z]|!\[|\]\s*\(", text)


def clean(text):
    from secrets_vault import redact
    return (len(text) <= LIMIT and "[REDACTED]" not in text and redact(text) == text
            and not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]", text))


def validate_text(text):
    if not clean(text) or re.search(r"https?://", text, re.I) or active_content(text):
        raise ValueError(UNSAFE)


@dataclass
class Documents:
    root: Path
    editable: Callable
    save_text: Callable
    invalidate: Callable
    folders: Callable

    def target(self, mode, name, folders=None, *, source=False):
        if (mode not in ("new", "edit") or not isinstance(name, str) or not name.strip()
                or any(not part or part.startswith(".") or part != part.strip()
                       for part in name.split("/"))
                or any(not c.isprintable() or c in ":\\" for c in name)
                or not clean(name)):
            raise ValueError(INVALID)
        rel = Path(name)
        if mode == "new" and not rel.suffix:
            rel = rel.with_suffix(".md")
        p = self.root / rel
        allowed = EXTENSIONS.union(media.FORMATS) if source and mode == "edit" else EXTENSIONS
        if (rel.is_absolute() or rel.suffix.lower() not in allowed
                or rel.stem.lower() in {"agents", "claude", "skill", "gemini"}
                or codenotes.is_secret(p) or self.root.parent.is_symlink()
                or self.root.is_symlink() or p.resolve() != self.root.resolve() / rel
                or p.is_symlink() or not self.editable(p.resolve(), folders=folders)):
            raise ValueError(INVALID)
        if mode == "new":
            if p.exists() or (p.parent != self.root and not p.parent.is_dir()):
                raise ValueError(INVALID)
        elif not p.is_file() or p.stat().st_nlink != 1:
            raise ValueError(INVALID)
        return p

    def choices(self, *, sources=False):
        if self.root.is_symlink() or self.root.parent.is_symlink():
            return []
        items = []
        folders = self.folders()
        allowed = EXTENSIONS.union(media.FORMATS) if sources else EXTENSIONS
        for folder, dirs, names in os.walk(self.root):
            dirs[:] = [d for d in dirs if not d.startswith(".")]
            for name in names:
                if Path(name).suffix.lower() not in allowed:
                    continue
                rel = str((Path(folder) / name).relative_to(self.root))
                try:
                    self.target("edit", rel, folders, source=sources)
                except (ValueError, OSError, RuntimeError):
                    continue
                items.append(rel)
        return sorted(items)

    def preview(self, mode, name):
        p = self.target(mode, name)
        target = dict(mode=mode, path=str(p.relative_to(self.root)))
        text = ""
        if mode == "edit":
            ext = p.suffix.lower()
            if ext in office.FORMATS:
                raw = self.office_bytes(p)
                text = office.process(raw, ext)
            else:
                with p.open("rb") as stream:
                    raw = stream.read(4 * LIMIT + 1)
                try:
                    text = raw.decode("utf-8")
                except UnicodeError:
                    raise ValueError(UNSAFE) from None
            validate_text(text)
            target["version"] = hashlib.sha256(raw).hexdigest()
        return dict(file=target, original=text.replace("\r\n", "\n"))

    @staticmethod
    def office_bytes(p, expected=None):
        with p.open("rb") as stream:
            raw = stream.read(office.MAX_BYTES + 1)
        if expected and hashlib.sha256(raw).hexdigest() != expected:
            raise ValueError(CHANGED)
        return raw

    def verify(self, file):
        if not isinstance(file, dict):
            raise ValueError(INVALID)
        preview = self.preview(file.get("mode"), file.get("path"))
        if file != preview["file"]:
            raise ValueError(CHANGED)
        return preview["original"]

    def sources(self, destination, items, *, checked):
        """Read the selected inputs in order. Only checked descriptors can be queued."""
        if (not isinstance(destination, dict) or destination.get("mode") != "new"
                or not isinstance(items, list) or not 1 <= len(items) <= SOURCE_LIMIT):
            raise ValueError(SOURCE_ERROR)
        seen = set()
        sources = []
        deadline = time.monotonic() + media.TIMEOUT
        for item in items:
            if checked and (not isinstance(item, dict) or item.get("mode") != "edit"):
                raise ValueError(SOURCE_ERROR)
            path = item.get("path") if checked else item
            if not isinstance(path, str) or path in seen:
                raise ValueError(SOURCE_ERROR)
            current = self.source_preview(path, deadline, item if checked else None)
            seen.add(path)
            sources.append(current)
        return sources

    def source_preview(self, path, deadline, expected=None):
        ext = Path(path).suffix.lower()
        if ext in media.FORMATS:
            p = self.target("edit", path, source=True)
            with p.open("rb") as stream:
                raw = stream.read(media.MAX_BYTES + 1)
            version = hashlib.sha256(raw).hexdigest()
            if expected is not None and expected.get("version") != version:
                raise ValueError(CHANGED)
            text = media.read(raw, ext, version, LIMIT, deadline, validate_text)
            file = dict(mode="edit", path=path, version=version, textVersion=core.stamp(text))
            current = dict(file=file, original=text)
        else:
            current = self.preview("edit", path)
        if expected is not None and expected != current["file"]:
            raise ValueError(CHANGED)
        if not current["original"].strip():
            raise ValueError(SOURCE_ERROR)
        return current

    def source_versions(self, sources, destination):
        """Check freshness for review without displaying any unconfirmed replacement text."""
        versions = []
        for source in sources:
            name = source["path"]
            if destination["mode"] != "new" or destination["path"].casefold() == name.casefold():
                raise ValueError(INVALID)
            try:
                p = self.target("edit", name, source=True)
                ext = p.suffix.lower()
                limit = office.MAX_BYTES if ext in office.FORMATS else 4 * LIMIT
                if ext in media.FORMATS:
                    limit = media.MAX_BYTES
                with p.open("rb") as stream:
                    versions.append(hashlib.sha256(stream.read(limit+1)).hexdigest())
            except (OSError, RuntimeError, ValueError):
                versions.append(None)
        return versions

    def review(self, record, req):
        if record.get("state") not in ("delivered", "handoff") or record.get("saved"):
            raise ValueError(core.STALE)
        if req.get("mode") == "new":
            file = self.preview("new", req.get("path"))["file"]
        else:
            file = record.get("file")
        old = self.verify(file)
        new = record["output"].replace("\r\n", "\n")
        if not clean(new) or not new.strip() or active_content(new):
            raise ValueError(UNSAFE)
        ext = Path(file["path"]).suffix.lower()
        source = record.get("file") or {}
        original_ext = Path(source.get("path", "")).suffix.lower()
        office_edit = source.get("mode") == "edit" and original_ext in office.FORMATS
        if ext in office.FORMATS:
            if office_edit:
                if ext != original_ext:
                    raise ValueError(INVALID)
                if file != source:
                    self.verify(source)
            else:
                office.validate(dict(format=office.FORMATS[ext], mode="new"), new)
        elif ext != ".txt" or old.endswith("\n"):
            new = new.rstrip("\n") + "\n"
        sources = record.get("sources", [])
        versions = self.source_versions(sources, file)
        proof = core.stamp([file, new, record["token"], versions])
        if req["action"] == "review_file":
            if sources:
                changed = [i for i, (src, version) in enumerate(zip(sources, versions), 1)
                           if src["version"] != version]
                return dict(file=file, preview=proof, output=new, changes=[], changedSources=changed)
            if ext in office.FORMATS and file["mode"]=="edit":
                before, after = office.values(old), office.values(new)
                changes = [dict(ref=k.removesuffix(":n"), before=v, after=after[k])
                           for k,v in before.items() if v!=after[k]]
                return dict(file=file, preview=proof, output=new, changes=changes)
            before, after = old.splitlines(keepends=True), new.splitlines(keepends=True)
            changes = [dict(line=i+1, before="".join(before[i:j]), after="".join(after[k:l]))
                       for tag, i, j, k, l in SequenceMatcher(None, before, after).get_opcodes()
                       if tag != "equal"]
            return dict(file=file, preview=proof, output=new, changes=changes)
        if req.get("preview") != proof:
            raise ValueError(core.STALE)
        p = self.target(file["mode"], file["path"])
        if ext in office.FORMATS and office_edit:
            original = self.target("edit", source["path"])
            body = office.process(self.office_bytes(original, source["version"]), ext, new)
            if office.process(body, ext) != new.rstrip("\n"):
                raise ValueError(office.INVALID)
        elif ext in office.FORMATS:
            body = office.create(ext, new)
        elif file["mode"] == "new":
            body = new.encode("utf-8")
        else:
            body = None
        if body is None:
            self.save_text(str(p), old, new)
        else:
            self.root.mkdir(exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=p.parent, delete=False) as tmp:
                staged = Path(tmp.name)
            try:
                staged.write_bytes(body)
                self.target(file["mode"], file["path"])
                if file["mode"] == "edit":
                    staged.chmod(p.stat().st_mode & 0o777)
                    self.office_bytes(p, file["version"])
                    os.replace(staged, p)
                else:
                    os.link(staged, p)
            finally:
                staged.unlink(missing_ok=True)
        record["saved"] = str(p)
        self.invalidate()
