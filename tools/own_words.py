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
