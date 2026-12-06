"""AI が会話の中で作った・直したファイル（登録フォルダの外でも、読むだけで開けるようにする）。

チャットの「この返事で作った・直した資料」のカードは、一時フォルダ（/tmp など）や未登録のフォルダのファイルも指す。
登録フォルダの外は資料ビューアで開けないので、AI が書いたと記録にあるファイルに限って、読むだけで通す。
- Claude Code: ~/.claude の会話の記録（Edit・Write など。15_claude.py の claude_sessions の edits）
- Codex など: Bridge が残した記録（<chat_logs>/edits/*.json の files。tools/codex_edits.py）
"""
from __future__ import annotations

import json
import time
from pathlib import Path

_TTL = 10   # 秒。開くたびに会話の記録を読み直さない
_cache: dict = {"t": 0.0, "paths": frozenset()}


def _codex_paths(chat_logs: Path) -> set[str]:
    out = set()
    for f in (Path(chat_logs) / "edits").glob("*.json"):
        try:
            out.update((json.loads(f.read_text(encoding="utf-8")).get("files") or {}).keys())
        except (OSError, ValueError, AttributeError):
            continue
    return out


def paths(claude_sessions, chat_logs: Path) -> frozenset:
    now = time.monotonic()
    if now - _cache["t"] < _TTL:
        return _cache["paths"]
    got = set()
    try:
        for s in claude_sessions():
            got.update(s.get("edits") or {})
    except Exception:
        pass
    got |= _codex_paths(chat_logs)
    _cache.update(t=now, paths=frozenset(str(Path(p).resolve()) for p in got if p.startswith("/")))
    return _cache["paths"]


def made_by_ai(q: Path, claude_sessions, chat_logs: Path) -> bool:
    """q（resolve 済み）を AI が会話の中で書いたか"""
    return str(q) in paths(claude_sessions, chat_logs)
