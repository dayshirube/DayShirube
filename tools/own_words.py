"""What the person wrote to the AI in a period, in their own words.

The weekly review (/weekly) quotes these to talk about how the person acted and decided, instead of listing results again.
Reads the conversation records of Claude Code and Codex on this PC. Nothing is written.
"""
from __future__ import annotations

import datetime as dt
import json
import re
from pathlib import Path

from activity import _local, _text
from secrets_vault import redact

MIN_CHARS = 25        # shorter ones are mostly "yes", "go on" and button texts
MAX_CHARS = 1500      # longer ones are mostly prompts written for the AI, not thoughts
SHOW_CHARS = 400
PER_DAY = 35
_INJECTED = re.compile(r"<(system-reminder|pasted_content|environment_context|user_instructions)\b.*?</\1[^>]*>", re.S)
# Requests that a button of the screen wrote: they have headings or code, or name a skill
_BUTTON = re.compile(r"^#{1,3} |^```|[（(]/[a-z][a-z-]+", re.M)
_PREFACE = re.compile(r"\A.*?\n\n---\n\n", re.S)   # DayShirube puts its instructions above the first Codex message


def _clean(text: str, codex: bool) -> str:
    text = _INJECTED.sub(" ", text)
    if codex:
        text = _PREFACE.sub("", text)
    return "" if _BUTTON.search(text) else " ".join(text.split())


def _messages(f: Path, codex: bool):
    with f.open(encoding="utf-8", errors="replace") as fh:
        for line in fh:
            if '"user_message"' not in line if codex else '"type":"user"' not in line:
                continue
            try:
                o = json.loads(line)
            except ValueError:
                continue
            if codex:
                p = o.get("payload") or {}
                text = p.get("message") if p.get("type") == "user_message" else ""
            elif o.get("type") != "user" or o.get("isMeta") or o.get("isSidechain"):
                continue
            else:
                text = _text((o.get("message") or {}).get("content"))
            at = _local(o.get("timestamp") or "")
            if at and text:
                yield at, _clean(str(text), codex)


def collect(start: dt.date, end: dt.date, claude_homes: list[Path], codex_homes: list[Path]) -> list[tuple[dt.datetime, str]]:
    """Messages of the days start..end in order, each text once."""
    since = dt.datetime.combine(start, dt.time()).timestamp()
    files = [(f, False) for h in claude_homes for f in (h / "projects").glob("*/*.jsonl")]
    files += [(f, True) for h in codex_homes for f in (h / "sessions").glob("*/*/*/rollout-*.jsonl")]
    seen: dict[str, dt.datetime] = {}
    for f, codex in files:
        try:
            if f.stat().st_mtime < since:
                continue
            for at, text in _messages(f, codex):
                if start <= at.date() <= end and MIN_CHARS <= len(text) <= MAX_CHARS and not text.startswith(("<", "[Request", "# AGENTS.md")):
                    seen[text] = min(at, seen.get(text, at))
        except OSError:
            continue
    return sorted((at, text) for text, at in seen.items())


_IMAGE = re.compile(r"\[Image:[^\]]*\]")
MIN_REQUEST = 6
REQUEST_CHARS = 120


def _used_skill(content) -> bool:
    return isinstance(content, list) and any(
        isinstance(c, dict) and c.get("type") == "tool_use" and c.get("name") == "Skill" for c in content)


def _requests(f: Path):
    """(time, text) of each request in one Claude Code record that was answered without a skill, and the folder it started in."""
    folder, waiting, out = None, None, []
    with f.open(encoding="utf-8", errors="replace") as fh:
        for line in fh:
            if waiting and '"name":"Skill"' in line or '"type":"user"' in line:
                try:
                    o = json.loads(line)
                except ValueError:
                    continue
                content = (o.get("message") or {}).get("content")
                if o.get("type") == "assistant" and _used_skill(content):
                    waiting = None
                if o.get("type") != "user" or o.get("isMeta") or o.get("isSidechain"):
                    continue
                folder = folder or o.get("cwd")
                text, at = _text(content), _local(o.get("timestamp") or "")
                if not text or not at:   # a tool result: still the same request
                    continue
                if waiting:
                    out.append(waiting)
                origin = o.get("origin")
                written = not isinstance(origin, dict) or origin.get("kind") in (None, "human")
                text = _IMAGE.sub(" ", _clean(text, False)).strip() if written and o.get("promptSource") != "system" else ""
                usable = MIN_REQUEST <= len(text) <= MAX_CHARS and not text.startswith(("<", "/", "[Request"))
                waiting = (at, text) if usable else None
    return folder, [*out, waiting] if waiting else out


def requests(start: dt.date, end: dt.date, claude_home: Path) -> dict[str, list[tuple[dt.datetime, str]]]:
    """What was asked of Claude Code without using a skill, by the folder of the conversation, each text once a day."""
    since = dt.datetime.combine(start, dt.time()).timestamp()
    found: dict[str, dict] = {}
    for f in (claude_home / "projects").glob("*/*.jsonl"):
        try:
            if f.stat().st_mtime < since:
                continue
            folder, rows = _requests(f)
        except OSError:
            continue
        for at, text in rows:
            if folder and start <= at.date() <= end:
                key = (at.date(), text)
                seen = found.setdefault(str(folder), {})
                seen[key] = min(at, seen.get(key, at))
    return {folder: sorted((at, redact(text)[:REQUEST_CHARS]) for (_, text), at in seen.items()) for folder, seen in found.items()}


def digest(items: list[tuple[dt.datetime, str]]) -> str:
    """A readable selection. On a busy day the longer messages stay: that is where people explain themselves."""
    days: dict[dt.date, list] = {}
    for at, text in items:
        days.setdefault(at.date(), []).append((at, text))
    out = []
    for day, rows in days.items():
        picked = sorted(sorted(rows, key=lambda r: -len(r[1]))[:PER_DAY])
        out.append(f"## {day.isoformat()}（{len(rows)}件のうち{len(picked)}件）")
        for at, text in picked:
            text = redact(text)
            out.append(f"- {at:%H:%M} {text[:SHOW_CHARS]}{'…' if len(text) > SHOW_CHARS else ''}")
    return "\n".join(out)
