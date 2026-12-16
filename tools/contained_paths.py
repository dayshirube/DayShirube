"""Workspace files and imported trees that must not follow links."""
from __future__ import annotations

import os
from pathlib import Path


def linked(path: Path) -> bool:
    return path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction())


def child(root: Path, relative: str | Path) -> Path:
    """Allow a trusted root (including a workspace alias), never a redirected child."""
    rel = Path(relative)
    if rel.anchor or ".." in rel.parts:
        raise ValueError("フォルダ内の相対パスを指定してください")
    path = root
    for part in rel.parts:
        path = path / part
        if linked(path):
            raise ValueError("シンボリックリンクは使えません")
    return path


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
