"""Check that a file DayShirube AI just edited can still be parsed (tools/bridge_ai_agent.py). Nothing in the file is run.

problem(path) returns "line 3: invalid syntax" style text, or None when the file parses or cannot be judged:
an unknown type, a template, a very large file, or JavaScript on a PC without Node.js.
"""
from __future__ import annotations

import ast
import json
import os
import shutil
import subprocess
import warnings
from pathlib import Path

MAX_BYTES = 2_000_000
NODE_PLACES = ("/opt/homebrew/bin/node", "/usr/local/bin/node")
JS = {".js", ".cjs", ".mjs"}
TEMPLATED = {".json", ".yaml", ".yml", ".toml"}   # "{{" there means a template (Helm, cookiecutter), not data


def _at(line, message) -> str:
    return f"{line}行目: {message}" if line else str(message)


def _python(text: str) -> str | None:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            ast.parse(text)
    except SyntaxError as ex:
        return _at(ex.lineno, ex.msg)
    except (ValueError, RecursionError, MemoryError):
        return None
    return None


def _json(text: str) -> str | None:
    try:
        json.loads(text)
    except json.JSONDecodeError as ex:
        return _at(ex.lineno, ex.msg)
    except RecursionError:
        return None
    return None


def _yaml(text: str) -> str | None:
    import yaml
    try:
        for _ in yaml.compose_all(text, Loader=getattr(yaml, "CSafeLoader", yaml.SafeLoader)):   # custom tags are fine here
            pass
    except yaml.YAMLError as ex:
        mark = getattr(ex, "problem_mark", None)
        return _at(mark.line + 1 if mark else None, getattr(ex, "problem", None) or "invalid YAML")
    except RecursionError:
        return None
    return None


def _toml(text: str) -> str | None:
    try:
        import tomllib
    except ImportError:   # Python 3.10 and older
        return None
    try:
        tomllib.loads(text)
    except tomllib.TOMLDecodeError as ex:
        return str(ex)
    return None


def _node() -> str | None:
    return shutil.which("node") or next((p for p in NODE_PLACES if os.access(p, os.X_OK)), None)


def _javascript(path: Path) -> str | None:
    node = _node()
    if not node:
        return None
    env = {k: v for k, v in os.environ.items() if k != "NODE_OPTIONS"}   # it can load other code
    try:
        r = subprocess.run([node, "--check", str(path)], capture_output=True, text=True, encoding="utf-8", errors="replace",
                           timeout=20, env=env)
    except (OSError, subprocess.SubprocessError):
        return None
    lines = r.stderr.splitlines()
    error = next((x for x in lines if x.startswith("SyntaxError")), None)
    if r.returncode == 0 or not error:   # a crash of Node itself says nothing about the file
        return None
    line = next((x.rsplit(":", 1)[1] for x in lines if f"{path.name}:" in x and x.rsplit(":", 1)[-1].isdigit()), None)
    return _at(line, error.removeprefix("SyntaxError: "))


def problem(path: Path) -> str | None:
    kind = path.suffix.lower()
    if kind not in {".py", *TEMPLATED, *JS}:
        return None
    if kind == ".json" and (path.name.startswith(("tsconfig", "jsconfig")) or path.parent.name == ".vscode"):   # comments are allowed
        return None
    try:
        if path.stat().st_size > MAX_BYTES:
            return None
        text = path.read_text(encoding="utf-8-sig")
    except (OSError, ValueError):
        return None
    if kind in JS:
        return _javascript(path)
    if kind in TEMPLATED and ("{{" in text or "{%" in text):
        return None
    return {".py": _python, ".json": _json, ".toml": _toml}.get(kind, _yaml)(text)


class Watch:
    """Follows the files edited in one turn. A file that was already broken before the edit is mentioned but not insisted on."""

    def __init__(self):
        self.before: dict[Path, str | None] = {}

    def opening(self, path: Path) -> None:
        """Call before each write."""
        if path not in self.before:
            self.before[path] = problem(path)

    def note(self, path: Path) -> str:
        """What to add to the tool result after the write."""
        now = problem(path)
        if not now:
            return ""
        if self.before.get(path):
            return f"\n（このファイルには、書き換える前から構文エラーがあります。今のエラー: {now}）"
        return f"\n構文エラーになっています（{now}）。返事をする前に直してください。"

    def broken(self) -> dict[Path, str]:
        """Files this turn broke and has not repaired."""
        return {p: now for p, was in self.before.items() if not was and (now := problem(p))}
