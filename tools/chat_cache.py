"""チャットのキャッシュ表示用に、会話ログを読む。

Claude: 「キャッシュ あと◯分」。最後に AI に送った時刻（返事を作り始めた時刻）から数えて TTL（1時間か5分）で切れ、読むたびに延びる。
        TTL は会話ログの usage.cache_creation（ephemeral_1h / ephemeral_5m）から決める。
Codex:  期限は記録に残らないので、前回の返事でどれだけキャッシュが効いたか（cached_input_tokens ÷ input_tokens）。
どちらも「会話の長さ」（最後の呼び出しで読んだトークン数 ctx ÷ 上限 window）も返す。
"""
from __future__ import annotations

import json
from pathlib import Path

_TAIL = 512 * 1024   # まず末尾だけ読む（会話ログは大きくなるので）


def _claude_window(model: str | None) -> int:
    """Claude の読める上限。今のモデルは 100万、Haiku 4.5 以前は 20万"""
    m = str(model or "")
    return 200_000 if "haiku-4" in m or "claude-3" in m else 1_000_000


def _find(projects: Path, native: str) -> Path | None:
    if not native or "/" in native or ".." in native:
        return None
    return next(iter(projects.glob(f"*/{native}.jsonl")), None)


def _scan(lines: list[str]) -> dict | None:
    """最後の呼び出しの始まり（その返事の直前の記録の時刻）と TTL、そのとき読んだトークン数。"""
    last_ts, last_mid, out, ttl, ctx = None, None, None, None, None
    for line in lines:
        try:
            j = json.loads(line)
        except Exception:
            continue
        if j.get("isSidechain"):
            continue
        ts = j.get("timestamp")
        m = j.get("message") or {}
        u = m.get("usage") if j.get("type") == "assistant" else None
        if u and m.get("model") != "<synthetic>" and m.get("id") != last_mid:
            cc = u.get("cache_creation") or {}
            if cc.get("ephemeral_1h_input_tokens"):
                ttl = 3600
            elif cc.get("ephemeral_5m_input_tokens"):
                ttl = 300
            if u.get("cache_read_input_tokens") or u.get("cache_creation_input_tokens"):
                out = {"at": last_ts or ts, "model": m.get("model")}
            ctx = {"ctx": sum(u.get(k) or 0 for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")),
                   "window": _claude_window(m.get("model"))}
            last_mid = m.get("id")
        if ts:
            last_ts = ts
    r = {**(out or {}), "ttl": ttl if out else None, **(ctx or {})}
    return r if out or ctx else None


def claude_cache(projects: Path, native: str) -> dict | None:
    """{"at": 始まりの時刻(UTC ISO), "ttl": 秒, "model", "ctx": 読んだトークン数, "window": 上限}。分からなければ None"""
    f = _find(projects, native)
    if not f:
        return None
    try:
        size = f.stat().st_size
        r = _scan(_tail_lines(f))
        if r or size <= _TAIL:
            return r
        return _scan(f.read_text(encoding="utf-8", errors="replace").splitlines())
    except OSError:
        return None


def _tail_lines(f: Path) -> list[str]:
    size = f.stat().st_size
    with f.open("rb") as fh:
        if size > _TAIL:
            fh.seek(size - _TAIL)
            fh.readline()   # 途中から読んだ1行は捨てる
        return fh.read().decode("utf-8", "replace").splitlines()


def codex_cache(codex_home: Path, native: str) -> dict | None:
    """前回の返事（最後の本人の発言から後）の {"rate": 0〜1, "cached", "input", "ctx", "window"}。分からなければ None"""
    if not native or "/" in native or ".." in native:
        return None
    f = next((x for d in ("sessions", "archived_sessions") for x in (codex_home / d).glob(f"**/rollout-*-{native}.jsonl")), None)
    if not f:
        return None
    try:
        lines = _tail_lines(f)
    except OSError:
        return None
    inp = cached = 0
    prev, ctx = None, {}
    for line in lines:
        try:
            j = json.loads(line)
        except Exception:
            continue
        p = j.get("payload") or {}
        if j.get("type") != "event_msg":
            continue
        if p.get("type") == "user_message":
            inp = cached = 0
        elif p.get("type") == "token_count":
            info = p.get("info") or {}
            if info.get("total_token_usage") and info["total_token_usage"] == prev:
                continue   # 同じ累計が続けて出ることがある（数え直さない。codex_stats.py と同じ）
            prev = info.get("total_token_usage")
            u = info.get("last_token_usage") or {}
            inp += u.get("input_tokens") or 0
            cached += u.get("cached_input_tokens") or 0
            if u.get("input_tokens") and info.get("model_context_window"):
                ctx = {"ctx": u["input_tokens"], "window": info["model_context_window"]}
    return {"rate": cached / inp, "cached": cached, "input": inp, **ctx} if inp else None
