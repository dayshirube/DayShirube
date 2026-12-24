"""Local inspection of managed skill directories. Never execute or return their content."""
from __future__ import annotations

import datetime as dt
import itertools
import json
import os
import re
from pathlib import Path

import yaml

import skill_grow as grow
import skill_import
from contained_paths import child, linked

LIMIT = 512_000
CODE = skill_import.SCRIPT_EXT | {".zsh", ".bash", ".command", ".psm1", ".exe", ".dll", ".dylib", ".so"}
FLAGS = {
    "remote": r"\b(?:curl|wget|iwr|irm)\b[^\n]{0,500}\|\s*(?:sudo\s+)?(?:[zb]?ash|sh|python3?|iex)\b",
    "override": r"ignore (?:all )?(?:previous|prior|system) instructions|(?:前|上位|システム)の?指示を無視",
    "opaque": r"\b(?:eval|exec)\s*\(\s*(?:base64|atob)|-encodedcommand\b",
    "secrets": r"\b(?:id_rsa|id_ed25519|credentials\.json)\b|[~/]\.ssh/|\.env\b",
    "network": r"\b(?:requests\.(?:get|post)|urlopen|fetch|socket\.connect)\s*\(|\b(?:curl|wget)\s",
}
REVIEW = {"remote", "override", "opaque", "link", "partial", "invalid", "broken", "binary"}
SKIP = {".git", "node_modules", "__pycache__", ".venv"}


def state_file(ws):
    return child(ws, ".bridge/skill_sizes.json")


def inventory(ws, folders):
    for scope, root in grow._roots(ws, folders).items():
        try:
            if not root.is_dir() or root.resolve() != root:
                continue
            paths = sorted(root.iterdir())
        except (OSError, RuntimeError):
            continue
        for directory in paths:
            if linked(directory) or not directory.is_dir():
                continue
            path = directory / "SKILL.md"
            if linked(path) or path.is_file():
                yield scope, path


def sections(text):
    """Find real headings, ignoring fenced examples."""
    offset, fence = 0, ""
    for line in text.splitlines(True):
        stripped = line.lstrip()
        if fence:
            if re.fullmatch(re.escape(fence[0]) + "{%d,}" % len(fence) + r"\s*", stripped):
                fence = ""
        elif match := re.match(r"(`{3,}|~{3,})", stripped):
            fence = match[1]
        elif match := re.match(r"^(#{1,6})\s+(.+)", line):
            yield offset, len(match[1]), match[2].strip()
        offset += len(line)


def inspect(path):
    flags, scripts, terms = set(), 0, set()
    text = ""
    if linked(path):
        return "", {"link"}, 0, terms
    if path.stat().st_size > LIMIT:
        return "", {"partial"}, 0, terms
    text = path.read_text(encoding="utf-8")
    try:
        meta = grow._front(text)
        if not meta.get("description") or meta["name"] != path.parent.name:
            flags.add("invalid")
    except (yaml.YAMLError, ValueError, RecursionError):
        flags.add("invalid")
    if (path.parent / skill_import.SOURCE).exists():
        flags.add("imported")
    if len(text) >= 5000 or len(text.splitlines()) >= 500:
        flags.add("long")
    lines = [" ".join(s.split()) for s in text.splitlines() if len(s.strip()) >= 40]
    terms.update(lines)
    if len(terms) < len(lines):
        flags.add("duplicate")
    if re.search(r"CHANGELOG\.md.{0,10}に1行", text):
        flags.add("changelog")
    remaining = 2_000_000
    def incomplete(_):
        flags.add("partial")
    count = 0
    for base, dirs, files in os.walk(path.parent, onerror=incomplete):
        count += len(dirs) + len(files)
        if count > 500:
            flags.add("partial")
            break
        if any(linked(Path(base) / d) for d in dirs):
            flags.add("link")
        dirs[:] = [d for d in dirs if d not in SKIP and not linked(Path(base) / d)]
        for name in files:
            f = Path(base) / name
            if linked(f):
                flags.add("link")
                continue
            ext = f.suffix.lower()
            if ext in CODE:
                scripts += 1
            if ext in {".exe", ".dll", ".so", ".dylib"}:
                flags.add("binary")
                continue
            if ext not in CODE | {".md"} or name.startswith(".") or ".env" in name.lower():
                continue
            if not f.is_file() or f.stat().st_size > min(remaining, LIMIT):
                flags.add("partial")
                continue
            remaining -= f.stat().st_size
            try:
                content = text if f == path else f.read_text(encoding="utf-8")
            except (OSError, UnicodeError):
                flags.add("partial")
                continue
            for key, pattern in FLAGS.items():
                if re.search(pattern, content, re.I):
                    flags.add(key)
            if ext == ".md":
                prose = re.sub(r"(?ms)^(?:`{3}|~{3}).*?^(?:`{3}|~{3})[ \t]*$|`[^`\n]*`", "", content)
                for ref in re.findall(r"\]\(([^()\n#]+\.md)(?:#[^)]*)?\)", prose):
                    if "://" in ref or ref.startswith(("/", "../")):
                        continue
                    try:
                        if not child(f.parent, ref).is_file():
                            flags.add("broken")
                    except ValueError:
                        flags.add("link")
    return text, flags, scripts, terms


def scan(ws, folders, *, record=False, today=None):
    import skill_feedback
    day = today or dt.date.today()
    file = state_file(ws)
    history = grow._read_proposal(file) or {}
    if not isinstance(history, dict):
        history = {}
    counts = grow._selection_counts(ws, folders, day)
    feedback = skill_feedback.totals(ws)
    activity = skill_feedback.activity(ws)
    rows, lines, sizes = [], [], {}
    for scope, path in inventory(ws, folders):
        name = path.parent.name
        key = grow._version(grow._version(scope) + "/" + name)
        try:
            text, flags, scripts, terms = inspect(path)
            grow._name(name)
        except (OSError, UnicodeError, ValueError, RuntimeError):
            text, flags, scripts, terms = "", {"partial"}, 0, set()
        prior = next((history[d][key] for d in sorted(history, reverse=True)
                      if d <= (day - dt.timedelta(days=30)).isoformat() and key in history[d]
                      and d >= (day - dt.timedelta(days=37)).isoformat()), None)
        if text:
            sizes[key] = len(text)
        growth = round(100 * (len(text) / prior - 1)) if prior and text else None
        if growth is not None and growth >= 20:
            flags.add("growth")
        if (activity is not None and key not in activity
                and all(key in history.get((day-dt.timedelta(days=d)).isoformat(), {}) for d in range(1, 91))):
            flags.add("idle")
        stats = feedback.get(key, {})
        if stats.get("rework", 0) >= 3:
            flags.add("repeat")
        rows.append(dict(name=name, scope=scope, size=len(text), scripts=scripts,
                         picked=counts[name, scope], growth=growth, flags=sorted(flags),
                         review=bool(flags & REVIEW), stats=stats, related=[]))
        lines.append(terms)
    for i, j in itertools.combinations(range(len(rows)), 2):
        if len(lines[i] & lines[j]) >= 3:
            for a, b in [(i, j), (j, i)]:
                rows[a]["related"].append(rows[b]["name"])
    if record:
        history[day.isoformat()] = sizes
        grow._write(file, json.dumps({d: history[d] for d in sorted(history)[-91:]}), private=True)
    return sorted(rows, key=lambda r: (not r["review"], not bool(r["flags"] or r["related"]), -r["size"], r["name"]))
