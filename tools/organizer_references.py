"""構成案の参照元を静的に調べる。結果にはファイル名・行・理由だけを載せる。"""
import ast
from itertools import chain
import os
from pathlib import Path
import re
from urllib.parse import unquote

from organizer_files import MARKDOWN, MAX_TEXT, WIKI_LINK, _local_target, _name, _targets
from organizer_layout import CODE, CONFIG, FIXED_DIRS, GENERATED, conventional, private

TEXT = CODE | CONFIG | MARKDOWN | {".gradle", ".txt", ".mk", ".bat", ".cmd"}
JS = {".js", ".mjs", ".cjs", ".ts", ".jsx", ".tsx", ".mts", ".cts"}
TS_OUTPUT = {".ts": ".js", ".tsx": ".js", ".mts": ".mjs", ".cts": ".cjs"}
PATHS = re.compile(r"""["']([^"'\n]+)["']|([^\s"'()\[\]{}<>;,=]+)""")
ANCHOR = re.compile(r"\b(?:__file__|__dirname|__filename)\b|import\.meta\.url|\bdirname\b.*(?:\$0|BASH_SOURCE)")
MAX_IMPACTS = 24


def _files(lib, ws, failed):
    for folder, dirs, files in os.walk(lib.root, onerror=failed):
        base = Path(folder)
        visible = []
        for name in sorted(dirs):
            path = base / name
            if private(path) or name in GENERATED or path.is_symlink() or (path / ".git").exists():
                continue
            if name in FIXED_DIRS:
                if _name(name) not in lib.excluded and _name(path.relative_to(lib.root)) not in lib.excluded:
                    visible.append(name)
            elif not lib.blocked_dir(path, references=True):
                visible.append(name)
        dirs[:] = visible
        for name in sorted(files):
            path = base / name
            if (private(path) or path.is_symlink() or _name(name) in lib.excluded
                    or name.endswith(".lock") or name in {"package-lock.json", "pnpm-lock.yaml"}):
                continue
            if (not name.startswith(".") and path.suffix.lower() in TEXT) or conventional(path):
                yield path, path.relative_to(lib.root).as_posix()
    for path in chain((ws / "data/projects").glob("*.yaml"), (ws / "data/pack-reports").glob("*.json")):
        if not private(path) and path.resolve() == path:
            yield path, "workspace/" + path.relative_to(ws).as_posix()


def _literals(line):
    yield from _targets(line)
    for match in PATHS.finditer(line):
        value = match[1] or match[2]
        yield value
        if " " in value:  # 例: package.json の scripts にあるコマンド
            yield from value.split()


def _path_matches(path, target):
    plain = _name(os.path.normpath(path))
    if plain == _name(target):
        return True
    if target.suffix.lower() in TS_OUTPUT and plain == _name(target.with_suffix(TS_OUTPUT[target.suffix.lower()])):
        return True
    return (target.suffix.lower() in JS and not path.suffix
            and plain in {_name(target.with_suffix("")), _name(target.parent) if target.stem == "index" else ""})


def _incoming_line(line, path, source, root):
    if any(_name(Path(m[1]).name) in {_name(source.name), _name(source.stem)} for m in WIKI_LINK.finditer(line)):
        return True
    for value in _literals(line):
        local = _local_target(value.replace("\\", "/"))
        if local and (_path_matches(path.parent / local, source) or _path_matches(root / local, source)):
            return True
    return False


def _modules(text):
    try:
        tree = ast.parse(text)
    except (SyntaxError, ValueError, RecursionError):
        return
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                yield node.lineno, 0, alias.name
        elif isinstance(node, ast.ImportFrom):
            prefix = node.module or ""
            if prefix:
                yield node.lineno, node.level, prefix
            for alias in node.names:
                if alias.name != "*":
                    yield node.lineno, node.level, ".".join(filter(None, (prefix, alias.name)))


def _python_hits(body, reader, source, dest, root):
    for line, level, module in _modules(body):
        child = Path(*module.split(".")).with_suffix(".py")
        base = reader.parent
        if level > 1:
            for _ in range(level - 1):
                base = base.parent
        if reader == source:
            if reader.parent != dest.parent and (level or (base / child).is_file()
                    or (base / child.with_suffix("") / "__init__.py").is_file()):
                yield line, "このファイルからの相対参照"
        else:
            bases = (base,) if level else (base, root, root / "src")
            if any(_name(b / child) == _name(source) for b in bases):
                yield line, "モジュールの読み込み"


def _outgoing(line, reader, dest):
    if ANCHOR.search(line):
        return True
    if reader.suffix.lower() in MARKDOWN | {".html", ".htm"}:
        for token in _targets(line):
            local = _local_target(token)
            if local and not Path(local).is_absolute() and (reader.parent != dest.parent or _path_matches(reader.parent / local, reader)):
                return True
    if reader.parent == dest.parent:
        return False
    for token in _literals(line):
        value = _local_target(token.replace("\\", "/"))
        if not value or Path(value).is_absolute():
            continue
        if value.startswith(("./", "../")):
            return True
        if len(value) < 512 and Path(value).suffix and (reader.parent / value).is_file():
            return True
    return False


def impacts(lib, ws, source, dest):
    findings = []
    def add(label, line, reason):
        finding = {"path": label, "line": line, "reason": reason}
        if finding not in findings:
            findings.append(finding)

    def failed(error):
        add(os.path.relpath(error.filename, lib.root) if error.filename else ".", 0, "参照を確認できません")

    used = 0
    for index, (path, label) in enumerate(_files(lib, ws, failed)):
        if len(findings) >= MAX_IMPACTS:
            break
        if index >= 12000 or used >= 64_000_000:
            add(".", 0, "参照の調査上限に達しました")
            break
        try:
            if path == dest and path.samefile(source):
                continue  # 同じファイルを二つの名前で保持した段階からの再開。
            if not path.is_file() or path.stat().st_size > MAX_TEXT:
                add(label, 0, "参照を確認できません")
                continue
            body = path.read_text(encoding="utf-8-sig")
            used += path.stat().st_size
            if (path != source and source.parent != dest.parent and path.parent == source.parent
                    and path.suffix == source.suffix and source.suffix in {".tf", ".go"}):
                # Terraform と Go はディレクトリを単位にファイルをまとめて読み込む。
                add(label, 0, "同じフォルダから一緒に読み込まれるコード")
                continue
            if path != source and _name(source.stem) not in _name(unquote(body)) and source.stem != "index":
                continue
            for n, line in enumerate(body.splitlines(), 1):
                if path == source:
                    if _outgoing(line, source, dest):
                        add(label, n, "このファイルからの相対参照")
                        break
                elif _incoming_line(line, path, source, lib.root):
                    add(label, n, "移動元への参照")
                    break
            if path.suffix.lower() == ".py" and source.suffix.lower() == ".py":
                for n, reason in _python_hits(body, path, source, dest, lib.root):
                    add(label, n, reason)
                    break
        except (OSError, ValueError):
            add(label, 0, "参照を確認できません")
    return findings
