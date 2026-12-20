"""After an app update, find the person's customizations (extensions/) that may no longer fit the new core.

Errors while loading or drawing are caught on the screen (app/js/core/extensions.js). This module finds the silent ones:
a class, attribute, CSS variable or function of the core that an extension refers to and the new version no longer has.
For each version, .bridge/extension-check.json keeps the core names every extension relied on. After an update the names that
are gone are reported until the person has seen them. Nothing is executed and nothing is sent anywhere.
"""
from __future__ import annotations

import ast
import json
import re
import threading
from functools import lru_cache
from pathlib import Path

import extensions

NAME = re.compile(r"--[A-Za-z][\w-]*|[A-Za-z_$][\w$-]*")
DEFINED = re.compile(r"\b(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)")
SHARED = re.compile(r"^(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)", re.M)   # top level of a core file: seen by every script
CALLED = re.compile(r"(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(")
COMMENT = re.compile(r"/\*.*?\*/", re.S)
STRING = re.compile(r"\"(?:\\.|[^\"\\\n])*\"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`", re.S)
SELECTOR = re.compile(r"[.#]([A-Za-z_][\w-]{2,})|\[([a-z][a-z-]{2,})")
JS_SELECTOR = re.compile(r"(?<![\w/.)\]}])[.#]([A-Za-z_][\w-]{2,})|\[([a-z][a-z-]{2,})")   # in a string, "a.com" is not a class
VAR = re.compile(r"var\(\s*(--[\w-]+)")
MAX_FILE = 2 * 1024 * 1024
_LOCK = threading.Lock()


def _read(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8") if path.stat().st_size <= MAX_FILE else ""
    except (OSError, UnicodeError):
        return ""


@lru_cache(maxsize=2)
def core_names(app: Path, version: str) -> frozenset[str]:
    """Every name in the core's screens, and "name()" for what its scripts share. version is the cache key."""
    out: set[str] = set()
    for path in app.rglob("*"):
        rel = path.relative_to(app).as_posix()
        if path.suffix not in (".js", ".css", ".html") or rel.startswith(("vendor/", "guide/", "js/locales/")):
            continue
        text = _read(path)
        out.update(NAME.findall(text))
        if path.suffix == ".js":
            out.update(f"{name}()" for name in SHARED.findall(text))
    return frozenset(out)


def used_names(folder: Path) -> set[str]:
    """Names an extension's own CSS and JS refer to: selectors, CSS variables, and functions it calls but does not define."""
    out: set[str] = set()
    for path in sorted(folder.rglob("*")):
        if path.suffix not in (".js", ".mjs", ".css") or any(p.startswith(".") for p in path.relative_to(folder).parts):
            continue
        text = COMMENT.sub(" ", _read(path))
        out.update(VAR.findall(text))
        find = SELECTOR if path.suffix == ".css" else JS_SELECTOR
        if path.suffix == ".css":
            selectors = [s for s in re.findall(r"([^{}]*)\{", text) if not s.strip().startswith("@")]
        else:
            selectors = STRING.findall(text)
            own = set(DEFINED.findall(text))
            out.update(f"{name}()" for name in CALLED.findall(STRING.sub('""', text)) if name not in own)
        for selector in selectors:
            out.update(a or b for a, b in find.findall(selector))
    return out


def missing_calls(folder: Path, bridge) -> list[str]:
    """Functions that api.py and its helpers take from ctx["bridge"] and this version does not have."""
    def is_bridge(node) -> bool:
        return (isinstance(node, ast.Subscript) and isinstance(node.value, ast.Name) and node.value.id == "ctx"
                and isinstance(node.slice, ast.Constant) and node.slice.value == "bridge")

    out: set[str] = set()
    for path in sorted(folder.glob("*.py")):
        try:
            tree = ast.parse(_read(path))
        except (SyntaxError, ValueError):
            continue
        names = {t.id for n in ast.walk(tree) if isinstance(n, ast.Assign) and is_bridge(n.value) for t in n.targets if isinstance(t, ast.Name)}
        for n in ast.walk(tree):
            if isinstance(n, ast.Attribute) and (is_bridge(n.value) or isinstance(n.value, ast.Name) and n.value.id in names) \
                    and not hasattr(bridge, n.attr):
                out.add(n.attr)
    return sorted(out)


def _file(ws: Path) -> Path:
    return ws / ".bridge" / "extension-check.json"


def _state(ws: Path) -> dict:
    try:
        state = json.loads(_file(ws).read_text(encoding="utf-8"))
        return state if isinstance(state, dict) and isinstance(state.get("core"), str) and isinstance(state.get("names"), dict) else {}
    except (OSError, ValueError):
        return {}


def _remember(ws: Path, app: Path, version: str, items: list[dict], old: dict | None = None) -> None:
    core = core_names(app, version) if items else frozenset()
    names = {x["id"]: sorted(used_names(Path(x["path"])) & core) for x in items}
    state = {"core": version, "names": names}
    if state == old:
        return
    path = _file(ws)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(path)


def check(ws: Path, app: Path, version: str, bridge) -> dict:
    """{"from": version before the update or None, "to", "items": [{id, missing}]}. items lists only what may have broken."""
    with _LOCK:
        state, items = _state(ws), extensions.list_extensions(ws)
        if not state or state["core"] == version:   # no update since the last look: remember what they rely on now
            _remember(ws, app, version, items, state)
            return {"from": None, "to": version, "items": []}
        core = core_names(app, version) if items else frozenset()
        out = []
        for x in items:
            if not x["enabled"] or x["error"]:   # an error is already shown by the screen
                continue
            folder = Path(x["path"])
            gone = (set(state["names"].get(x["id"]) or []) & used_names(folder)) - core
            missing = sorted(gone | {f"{name}()" for name in missing_calls(folder, bridge)})
            if missing:
                out.append({"id": x["id"], "missing": missing})
        return {"from": state["core"], "to": version, "items": out}


def mark_seen(ws: Path, app: Path, version: str) -> None:
    with _LOCK:
        _remember(ws, app, version, extensions.list_extensions(ws))
