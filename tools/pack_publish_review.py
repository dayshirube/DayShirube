"""配布候補を実行せず、点検が必要な箇所を拾う。"""
from __future__ import annotations

import posixpath
import re
from pathlib import Path
from urllib.parse import unquote, urlsplit

from contained_paths import child
import organizer_files
import packs
import secrets_vault


ASSET_SUFFIXES = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svg", ".drawio", ".webm", ".mp4", ".woff", ".woff2", ".ttf",
}
LINK_FILES = organizer_files.MARKDOWN | {".html", ".htm", ".svg"}
SOURCE_HEADING = re.compile(r"(?im)^#{1,6}[ \t]+.*(?:出典|ライセンス|クレジット|sources?|credits|licen[cs]e|attribution)")
SOURCE_NAMES = {"license", "licence", "copying", "notice", "sources", "credits", "attribution"}
MAX_TEXT = 2_000_000


FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
CODE_SPAN = re.compile(r"(?<![\\`])(`+)(?!`).*?(?<!`)\1(?!`)")


def _markdown_link_text(body: str) -> str:
    """Mask examples only for link resolution, preserving offsets into the original."""
    lines = []
    fence = ""
    for line in body.splitlines(keepends=True):
        marker = FENCE.match(line.rstrip("\r\n"))
        if fence:
            if marker and marker[1].startswith(fence) and not marker[2].strip():
                fence = ""
        elif marker and (marker[1][0] == "~" or "`" not in marker[2]):
            fence = marker[1]
        else:
            lines.append(CODE_SPAN.sub(lambda m: " " * len(m[0]), line))
            continue
        lines.append(re.sub(r"[^\r\n]", " ", line))
    return "".join(lines)


def _link_problem(source: str, target: str, files: set[str]) -> str:
    try:
        link = urlsplit(target)
    except ValueError:
        return "リンクの書式を確認"
    relative = unquote(link.path)
    if link.scheme == "file" or re.match(r"^[A-Za-z]:[/\\]", target) or relative.startswith("\\"):
        return "手元のファイルを指すリンク"
    if link.scheme or link.netloc or not relative:
        return ""
    if relative in packs.FRAME_SHARED_ASSETS and Path(source).suffix.lower() in {".html", ".htm"}:
        return ""
    name = posixpath.normpath(posixpath.join(posixpath.dirname(source), relative))
    if name.startswith(("/", "../")) or name == "..":
        return "配布候補の外を指すリンク"
    if name not in files and not any(f.startswith(name + "/") for f in files) and name != ".":
        return "配布候補に参照先が見つからないリンク"
    return ""


def inspect(candidate: Path, paths: list[str], pack: dict, *, generated_scripts=()) -> dict:
    files = set(paths)
    ai_files = [path for path in paths if path in {"rules.md", "harness.yaml"}
                or path.startswith("skills/") and path.endswith("/SKILL.md")]
    source_files = [path for path in paths if Path(path).name.partition(".")[0].casefold() in SOURCE_NAMES]
    assets = [path for path in paths if Path(path).suffix.lower() in ASSET_SUFFIXES]
    findings, source_lines, unchecked = [], [], []
    if pack["network"] and "network" not in pack["permissions"]:
        findings.append(("pack.yaml", None, "通信先の記載に対して network 権限がありません"))

    for path in paths:
        file = child(candidate, path)
        with file.open("rb") as stream:
            block = stream.read(MAX_TEXT + 1)
        if len(block) > MAX_TEXT or b"\0" in block:
            unchecked.append(path)
            continue
        try:
            body = block.decode("utf-8-sig")
        except UnicodeDecodeError:
            unchecked.append(path)
            continue
        suffix = file.suffix.lower()
        if suffix in organizer_files.MARKDOWN:
            source_lines.extend((path, body.count("\n", 0, m.start()) + 1) for m in SOURCE_HEADING.finditer(body))
        for hit in secrets_vault.find_raw(body):
            line = body.count("\n", 0, hit["start"]) + 1
            findings.append((path, line, "秘密の値の可能性（" + hit["kind"] + "）"))
        if suffix in LINK_FILES:
            text = _markdown_link_text(body) if suffix in organizer_files.MARKDOWN else body
            for match in organizer_files.LINK.finditer(text):
                target = next(value for value in match.groups() if value is not None)
                if (path == "index.html" and target in generated_scripts
                        and match[0].lower().startswith("src")
                        and re.search(r"<script\s+$", text[:match.start()], re.I)):
                    continue
                problem = _link_problem(path, re.sub(r"\\([() ])", r"\1", target), files)
                if problem:
                    findings.append((path, body.count("\n", 0, match.start()) + 1, problem))

    findings.sort(key=lambda item: (item[0], item[1] or 0))
    return {"ai_files": ai_files, "source_files": source_files, "source_lines": source_lines, "assets": assets,
            "findings": findings, "unchecked": unchecked}
