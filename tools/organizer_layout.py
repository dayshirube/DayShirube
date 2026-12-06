"""登録した作業フォルダの現在の配置と、Bridge 標準での行き先の候補。"""
import fnmatch
import os
from pathlib import Path
import re

from codenotes import EXT_KIND, is_secret
from organizer_files import DOCUMENTS, ORIGINALS, MAX_SCAN, _name, digest, relative

CONFIG = {".yaml", ".yml", ".json", ".jsonc", ".toml", ".ini", ".cfg", ".conf", ".properties", ".xml"}
CODE = (set(EXT_KIND) - CONFIG) | {
    ".c", ".h", ".cc", ".cpp", ".hpp", ".cs", ".rb", ".rs", ".kt", ".swift", ".sql", ".php",
    ".cjs", ".mts", ".cts", ".css", ".scss", ".html", ".htm", ".vue", ".svelte", ".zsh",
}
IMPLEMENTATION_DIRS = {"src", "tools", "tests"}
GENERATED = {"coverage", "target", "out", "site-packages"}
# 入口・ツールが決まった名前で探すものは、配置案の横に固定理由を表示する。
FIXED_NAMES = {
    "package.json", "package-lock.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "yarn.lock",
    "pyproject.toml", "setup.py", "setup.cfg", "pipfile", "pipfile.lock", "poetry.lock", "uv.lock",
    "cargo.toml", "cargo.lock", "go.mod", "go.sum", "go.work", "makefile", "cmakelists.txt",
    "gemfile", "gemfile.lock", "composer.json", "composer.lock", "pom.xml", "jenkinsfile",
    "__init__.py", "__main__.py", "conftest.py", "pytest.ini", "tox.ini", "manage.py",
    "tsconfig.json", "jsconfig.json", "deno.json", "deno.jsonc", "pack.yaml",
    ".gitignore", ".gitattributes", ".gitmodules", ".gitlab-ci.yml", ".editorconfig", ".dockerignore",
}
FIXED_PATTERNS = ("dockerfile*", "*dockerfile", "docker-compose*.y*ml", "compose.y*ml", "compose.*.y*ml",
                  "requirements*.txt", "tsconfig.*.json", "*.config.js", "*.config.cjs", "*.config.mjs",
                  "*.config.ts", "build.gradle*", "settings.gradle*", "*.csproj", "*.sln")
FIXED_DIRS = {".github", ".circleci", ".devcontainer", ".vscode"}
PRIVATE = re.compile(r"(?:^|[._-])(?:secrets?|credentials?|tokens?|passwords?|service[-_]?account)(?:[._-]|$)", re.I)
DOC_TOPICS = (
    (("reports", "報告", "レポート"), ("月報", "月次レポート", "週報", "_report_")),
    (("procedures", "手順", "手順書"), ("手順", "_procedure_")),
    (("design", "設計"), ("設計", "_design_")),
)


def private(path):
    return is_secret(path) or bool(PRIVATE.search(path.name)) or path.name.lower().endswith(".tfvars.json")


def category(path):
    suffix = path.suffix.lower()
    if suffix in DOCUMENTS:
        return "document"
    if suffix in CONFIG:
        return "config"
    if suffix in CODE:
        return "code"
    return ""


def conventional(path):
    name = _name(path.name)
    return name in FIXED_NAMES or name in FIXED_DIRS or any(fnmatch.fnmatchcase(name, p) for p in FIXED_PATTERNS)


def fixed_reason(lib, path):
    name = _name(path.name)
    if _name(path) in lib.protected:
        return "登録時に固定・保護されたパス"
    if name in lib.entries:
        return "プロジェクトの入口"
    if conventional(path):
        return "ツールがこの位置から読み込みます"
    return ""


def resolve(lib, raw, *, destination=False, missing_ok=False):
    """表示、提案、決定、復元で同じ登録境界と移動先を使う。"""
    rel = relative(raw)
    if lib.inside_docs:
        if any(private(Path(part)) for part in rel.parts):
            raise ValueError("保護された項目です")
        return lib.resolve(raw, destination=destination, missing_ok=missing_ok)
    path = lib.root / rel
    kind = category(path)
    top = _name(rel.parts[0])
    if (not kind or fixed_reason(lib, path) or _name(rel.name) in lib.excluded
            or any(private(Path(part)) for part in rel.parts)
            or any(_name(p) in GENERATED for p in rel.parts[:-1])
            or (top in ORIGINALS and not (destination and kind == "document" and top in {"refs", "archive"}))):
        raise ValueError("このファイルは固定・保護されているか、構成整理の対象外です")
    dirs = {"docs", "refs", "archive"} if kind == "document" else IMPLEMENTATION_DIRS
    if destination and (len(rel.parts) < 2 or rel.parts[0] not in dirs):
        raise ValueError("この種類の移動先は " + "、".join(sorted(dirs)) + " の配下から選んでください")
    return lib.checked_file(rel, missing_ok=destination or missing_ok, layout=True)


def suggestion(rel, legacy):
    """仮の配置。設定は使うコード・ツールに合わせて AI が具体化する。"""
    kind, top = category(rel), rel.parts[0]
    if kind == "document":
        if top == "docs":
            return rel
        if top in legacy and legacy[top].startswith("docs/"):
            return Path(legacy[top], *rel.parts[1:])
        return Path("docs") / rel
    if top in IMPLEMENTATION_DIRS:
        return rel
    if len(rel.parts) > 1 and legacy.get(top) == "tools":
        return Path("tools", *rel.parts[1:])
    if (rel.stem.startswith("test_") or rel.stem.endswith(("_test", ".spec", ".test"))
            or top in {"test", "__tests__"}):
        return Path("tests", *(rel.parts[1:] if top in {"test", "__tests__"} else rel.parts))
    if rel.suffix.lower() in {".sh", ".zsh", ".ps1", ".bash"}:
        return Path("tools") / rel
    if kind == "config":
        return None  # ファイル名だけでは利用元を決められない。
    return Path("src") / rel


def placement(lib, rel, legacy):
    current = rel.as_posix()
    if lib.inside_docs and len(rel.parts) > 1:
        return current
    proposed = None if lib.inside_docs else suggestion(rel, legacy)
    if len(rel.parts) == 1 and category(rel) == "document":
        base = Path() if lib.inside_docs else Path("docs")
        name = rel.stem.casefold()
        for folders, words in DOC_TOPICS:
            if any(word in name for word in words):
                section = next((f for f in folders if (lib.root / base / f).is_dir()), None)
                if section or lib.inside_docs:
                    proposed = base / (section or folders[0]) / rel
                break
    if proposed is None:
        return ""
    target = proposed.as_posix()
    if target != current:
        try:
            if resolve(lib, target, destination=True).exists():
                return ""
        except (ValueError, OSError):
            return ""
    return target


def inventory(lib, legacy):
    items, fixed, directories, errors = [], [], [], []
    truncated = False
    for folder, dirs, files in os.walk(lib.root, onerror=errors.append):
        base = Path(folder)
        follow = []
        for name in sorted(dirs):
            if len(items) + len(fixed) + len(directories) >= MAX_SCAN:
                truncated = True
                break
            path = base / name
            if private(path) or path.is_symlink():
                continue
            reason = fixed_reason(lib, path)
            if not reason and base == lib.root and _name(name) in ORIGINALS:
                reason = "資料の原本を保管するフォルダ"
            if reason or (path / ".git").exists():
                fixed.append({"path": path.relative_to(lib.root).as_posix() + "/", "reason": reason or "別のリポジトリ"})
            elif _name(name) not in GENERATED and not lib.blocked_dir(path, layout=True):
                follow.append(name)
                directories.append(path.relative_to(lib.root).as_posix())
        dirs[:] = follow
        for name in sorted(files):
            if len(items) + len(fixed) + len(directories) >= MAX_SCAN:
                truncated = True
                break
            path = base / name
            if path.is_symlink() or private(path) or _name(name) in lib.excluded:
                continue
            rel = path.relative_to(lib.root)
            reason = fixed_reason(lib, path)
            if reason:
                fixed.append({"path": rel.as_posix(), "reason": reason, "category": category(path)})
            elif category(path):
                try:
                    resolve(lib, rel.as_posix())
                except (ValueError, OSError):
                    continue
                items.append({"path": rel.as_posix(), "category": category(path), "suggested": placement(lib, rel, legacy)})
        if truncated:
            break
    items.sort(key=lambda item: (item["path"] == item["suggested"], item["path"]))
    return {"items": items, "fixed": fixed, "directories": directories, "truncated": truncated, "unreadable": len(errors)}


def inspect_file(lib, raw, legacy):
    path = resolve(lib, raw)
    return {"path": raw, "category": category(path), "revision": digest(path),
            "suggested": placement(lib, path.relative_to(lib.root), legacy)}
