"""Workspace files and imported trees that must not follow links."""
from __future__ import annotations

import os
from pathlib import Path, PureWindowsPath


def linked(path: Path) -> bool:
    return path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction())


def _unsafe_part(part: str) -> bool:
    if part == ".." or ":" in part or "\x00" in part:
        return True
    if os.name != "nt":
        return False
    if hasattr(os.path, "isreserved"):
        return os.path.isreserved(part)
    return PureWindowsPath(part).is_reserved() or part.endswith((".", " "))


def _relative_parts(relative: str | Path) -> tuple[str, ...]:
    # Portable imports must also reject Windows traversal on POSIX.
    rel, win = Path(relative), PureWindowsPath(relative)
    if rel.anchor or win.anchor or any(_unsafe_part(part) for part in (*rel.parts, *win.parts)):
        raise ValueError("フォルダ内の相対パスを指定してください")
    return rel.parts


def child(root: Path, relative: str | Path) -> Path:
    """Allow a trusted root (including a workspace alias), never a redirected child."""
    path = root
    for part in _relative_parts(relative):
        name = os.path.basename(part)
        if name != part:
            raise ValueError("フォルダ内の相対パスを指定してください")
        path = path / name
        if linked(path):
            raise ValueError("シンボリックリンクは使えません")
    return path


def existing_child(root: Path, relative: str | Path) -> Path:
    """Select existing entries without following links or constructing a missing path."""
    if linked(root):
        raise ValueError("シンボリックリンクは使えません")
    current = root
    for part in _relative_parts(relative):
        with os.scandir(current) as entries:
            match = next((entry for entry in entries if entry.name == part), None)
        if match is None or linked(Path(match.path)):
            raise ValueError("登録したフォルダ内の実ファイルか実フォルダを指定してください")
        current = Path(match.path)
    return current


def registered_source(ws: Path, folders, value: str) -> Path:
    """Map a screen selection to a workspace entry before any filesystem probe."""
    requested = Path(value)
    if requested.parts[:1] == ("~",):
        requested = Path.home().joinpath(*requested.parts[1:])
    elif not requested.is_absolute():
        requested = ws / requested
    for root in (ws, *map(Path, folders)):
        if root.is_absolute() and requested.is_relative_to(root):
            return existing_child(root.resolve(strict=True), requested.relative_to(root))
    raise ValueError("ワークスペースか登録した作業フォルダの中から選んでください")


def check_tree(root: Path, *, skip=()) -> None:
    """Check every entry before a copy can dereference it or replace existing files."""
    if linked(root) or not root.is_dir():
        raise ValueError("実フォルダを指定してください")
    with os.scandir(root) as entries:
        for entry in entries:
            if entry.name in skip:
                continue
            path = Path(entry.path)
            if linked(path):
                raise ValueError(f"シンボリックリンクは使えません: {entry.name}")
            if entry.is_dir(follow_symlinks=False):
                check_tree(path, skip=skip)
            elif not entry.is_file(follow_symlinks=False):
                raise ValueError(f"通常のファイルを指定してください: {entry.name}")
