"""Put a value of the vault into a .env file, so that a program can use a token the AI never sees.

The chat card (app/js/features/chat-secret.js) shows the file and the name; pressing its button is the person's consent.
The AI writes that card, so the place is checked here: a .env file of a registered work folder that Git leaves out.
"""
from __future__ import annotations

import os
from pathlib import Path
import re
import subprocess
import tempfile

import env_values

KEY = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,99}")
_PLAIN = re.compile(r"[A-Za-z0-9_./:+=@%,~-]+")


class Exists(ValueError):
    """The setting already has another value; the screen asks before replacing it."""


def _line(key: str) -> re.Pattern:
    return re.compile(rf"(?P<lead>[ \t]*(?:export[ \t]+)?){key}[ \t]*=(?P<value>.*)")


def _quoted(value: str) -> str:
    if "\n" in value or "\r" in value:
        raise ValueError("複数行の値は .env に書き込めません")
    if _PLAIN.fullmatch(value):
        return value
    if "'" not in value:
        return f"'{value}'"
    if re.search(r'["\\$`]', value):   # programs read escapes in different ways
        raise ValueError("この値は記号の組み合わせのため .env に書き込めません。保管庫からコピーして入れてください")
    return f'"{value}"'


def _git_leaves_out(path: Path) -> bool:
    """True outside a repository, and for a file that Git ignores and does not track."""
    git = lambda *args: subprocess.run(["git", "-C", str(path.parent), *args], stdin=subprocess.DEVNULL,
                                       capture_output=True, text=True, timeout=10)
    try:
        if any((folder / ".git").exists() for folder in path.parents):
            return git("check-ignore", "-q", "--", str(path)).returncode == 0
        return True
    except (OSError, subprocess.SubprocessError):
        return False


def place(spec: dict, roots) -> tuple[Path, str]:
    """The checked file and setting name. `roots`: the folders the person registered."""
    key, text = str(spec.get("key") or ""), str(spec.get("file") or "")
    if not KEY.fullmatch(key):
        raise ValueError(".env の項目名には英数字と _ を使ってください")
    path = Path(os.path.expanduser(text))
    if not path.is_absolute():
        raise ValueError(".env の場所は絶対パスで指定してください")
    if not env_values.env_name(path.name) or path.is_symlink():
        raise ValueError("書き込めるのは .env のファイルだけです（見本とリンクは除きます）")
    path = path.parent.resolve() / path.name
    if not any(path.is_relative_to(Path(root).expanduser().resolve()) for root in roots):
        raise ValueError("登録した作業フォルダの外には書き込めません")
    if ".git" in path.parts or not path.parent.is_dir() or path.exists() and not path.is_file():
        raise ValueError(".env を置くフォルダが見つかりません")
    if not _git_leaves_out(path):
        raise ValueError("この .env は Git に入るため書き込みません。.gitignore に足してからやり直してください")
    return path, key


def _read(path: Path) -> str:
    return path.read_bytes().decode("utf-8") if path.exists() else ""


def check(path: Path, key: str, value: str, *, replace: bool = False) -> None:
    """Everything that can be refused, before the vault or the file changes."""
    new = _quoted(value)
    for line in _read(path).splitlines():
        if found := _line(key).fullmatch(line):
            old = found["value"].strip()
            if old[:1] in ("'", '"') and not re.fullmatch(r"""(['"]).*\1\s*(?:#.*)?""", old):
                raise ValueError(f"{key} の今の値が複数行のため、書き換えられません")
            if old not in ("", "''", '""', new) and not replace:
                raise Exists(f"{path.name} の {key} には別の値が入っています")


def _values(path: Path, key: str) -> list[str]:
    """What the setting holds now, without quotes and notes. Empty when the file or the line is gone."""
    out = []
    for line in _read(path).splitlines():
        if found := _line(key).fullmatch(line):
            text = found["value"].strip()
            quoted = re.fullmatch(r"""(['"])(.*)\1\s*(?:#.*)?""", text)
            out.append(quoted[2] if quoted else re.sub(r"(^|\s+)#.*$", "", text))
    return out


def renew(places: list, old: str, new: str, roots) -> tuple[list[dict], list[dict]]:
    """Follow a new value of the vault in the files that hold the old one. (places to remember, what happened to each)

    The vault is already saved, so a file that cannot be written is reported instead of raised. Another value there was
    put in by the person or a program: it stays until the screen has asked. A place that is gone is forgotten."""
    keep, results = [], []
    for spec in places:
        row = {"file": str(spec.get("file") or ""), "key": str(spec.get("key") or "")}
        state = {"done": True}
        try:
            path, key = place(row, roots)
            now = _values(path, key)
            if not now:
                results.append({**row, "gone": True})
                continue
            if any(value not in (old, new) for value in now):
                state = {"exists": True}
            else:
                check(path, key, new, replace=True)
                write(path, key, new)
        except (ValueError, OSError) as ex:
            state = {"error": str(ex)}
        keep.append(row)
        results.append({**row, **state})
    return keep, results


def write(path: Path, key: str, value: str) -> None:
    """Set the value, leaving every other line as it is."""
    text, new = _read(path), _quoted(value)
    ending = "\r\n" if "\r\n" in text else "\n"
    lines, done = text.splitlines(keepends=True), False
    for i, line in enumerate(lines):
        body = line.rstrip("\r\n")
        if found := _line(key).fullmatch(body):
            lines[i], done = f"{found['lead']}{key}={new}{line[len(body):]}", True
    if not done:
        if lines and not lines[-1].endswith("\n"):
            lines[-1] += ending
        lines.append(f"{key}={new}{ending}")
    mode = path.stat().st_mode & 0o777 if path.exists() else 0o600
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".env.", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as out:
            out.write("".join(lines).encode("utf-8"))
        os.chmod(tmp, mode)
        os.replace(tmp, path)
    except BaseException:
        os.unlink(tmp)
        raise
