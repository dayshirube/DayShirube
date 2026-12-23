"""Keep why a reply failed, so the notice is still there when the conversation is opened again.

The history comes from the AI's own transcript (Claude) or from chat_logs/<session>.jsonl (the others), and neither has
the failures DayShirube shows. They are kept in chat_logs/notices/<session>.jsonl with the number of history entries
that came before each one. Transcripts only grow, so that position stays right.
"""
from __future__ import annotations

import json
from pathlib import Path

from secrets_vault import redact_record

FIELDS = ("text", "detail", "exit_code", "interrupted", "claude_quota")   # what chatFailureText reads


def _file(logs: Path, sid: str) -> Path:
    return logs / "notices" / f"{sid}.jsonl"


def _count(history: list[dict]) -> int:
    return sum(m.get("role") not in ("compaction", "error") for m in history)


def add(logs: Path, sid: str, history: list[dict], event: dict) -> None:
    """history: the conversation as it is now, which the notice follows."""
    f = _file(logs, sid)
    f.parent.mkdir(parents=True, exist_ok=True)
    record = {"after": _count(history), "event": redact_record({k: event[k] for k in FIELDS if event.get(k) is not None})}
    with f.open("a", encoding="utf-8") as fp:
        fp.write(json.dumps(record, ensure_ascii=False) + "\n")


def merge(logs: Path, sid: str, history: list[dict]) -> list[dict]:
    try:
        lines = _file(logs, sid).read_text(encoding="utf-8").splitlines()
    except OSError:
        return history
    waiting = []
    for line in lines:
        try:
            record = json.loads(line)
            waiting.append((int(record["after"]), {"role": "error", "event": dict(record["event"])}))
        except (ValueError, KeyError, TypeError):
            continue
    out, seen = [], 0
    for entry in history:
        if entry.get("role") != "compaction":
            while waiting and waiting[0][0] <= seen:
                out.append(waiting.pop(0)[1])
            seen += 1
        out.append(entry)
    return out + [notice for _, notice in waiting]
