"""このPCの個人APIキー用の予算目安。契約の残高と追加購入はCloudが管理する。docs/agents.md の「使える量の枠」。

profile.yaml:
  bridge_ai_quota:
    monthly_usd: 15         # 月の枠（API 代のドル）。書かなければ枠なし（今までどおり）
    extra_usd: 5            # その月だけ増やした個人APIキーの予算目安
    extra_month: "2026-11"  # extra_usd が効く月

枠を使い切ったら止めずに、軽いモデル（LIGHT_MODEL）に切り替えて続ける（tools/bridge_ai.py）。
画面には残りを割合で出す（設定の「AI とデータ」）。中では API 代（ドル）で数える（モデルで単価が数十倍違うため）。
"""
from __future__ import annotations

import datetime as dt
from pathlib import Path

LIGHT_MODEL = "gpt-6-luna"
TOPUP_USD = 5          # このPCで今月の予算目安を増やす1回の分
MAX_MONTHLY_USD = 1000


def this_month() -> str:
    return dt.date.today().strftime("%Y-%m")


def _num(v) -> float | None:
    try:
        n = float(v)
    except (TypeError, ValueError):
        return None
    return n if n >= 0 else None


def status(profile: dict, used: float | None) -> dict | None:
    """枠の状態。枠が無ければ None。used は今月の API 代（ドル）。"""
    q = profile.get("bridge_ai_quota") or {}
    monthly = _num(q.get("monthly_usd")) if isinstance(q, dict) else None
    if not monthly:
        return None
    m = this_month()
    extra = (_num(q.get("extra_usd")) or 0) if str(q.get("extra_month") or "") == m else 0
    total = monthly + extra
    used = float(used or 0)
    left = max(total - used, 0)
    return {"month": m, "monthly_usd": monthly, "extra_usd": extra, "total_usd": total, "used_usd": round(used, 4),
            "remaining_pct": round(left / total * 100) if total else 0, "over": used >= total, "light_model": LIGHT_MODEL}


def profile_prices(ws: Path) -> dict | None:
    import yaml
    try:
        profile = yaml.safe_load((ws / "data" / "profile.yaml").read_text(encoding="utf-8")) or {}
        prices = ((profile.get("agents") or {}).get("codex-api") or {}).get("prices")
        return prices if isinstance(prices, dict) else None
    except (OSError, AttributeError, yaml.YAMLError):
        return None


def monthly_usage(ws: Path, prices: dict | None = None) -> dict:
    """Sum local API usage for the current month, including historical Codex sessions."""
    import agents
    import codex_api
    import codex_stats
    import oneshot
    m = this_month()
    gen = ws / ".bridge"
    tok = codex_stats._HOME.set(agents.CodexAPI.home())
    try:
        ss, _ = codex_stats.sessions(gen / "codex_api_cache.json", None, set(), {})
    finally:
        codex_stats._HOME.reset(tok)
    groups = {}

    def add(group, amount):
        item = groups.setdefault(group, {"purpose": group, "count": 0, "cost": 0.0})
        item["count"] += 1
        if amount is None:
            item["unknown_price_count"] = item.get("unknown_price_count", 0) + 1
        else:
            item["cost"] += amount

    for session in ss:
        try:
            ended = dt.datetime.fromisoformat(str(session.get("end")).replace("Z", "+00:00"))
        except ValueError:
            continue
        if ended.astimezone().strftime("%Y-%m") == m:
            add("agent", codex_api.cost(session.get("mtok") or {}, prices)[0])
    for record in oneshot.records(gen):
        if str(record.get("at") or "")[:7] != m:
            continue
        job = record.get("job")
        if job in ("route", "skill_pick", "suggest", "chat-title", "chat-recap"):
            job = "assistant"
        amount = record.get("cost")
        add(job if job in ("agent", "morning", "next", "answer", "assistant") else "other",
            None if job == "agent" and amount is None else float(amount or 0))
    return {"total": round(sum(item["cost"] for item in groups.values()), 4),
            "groups": sorted(groups.values(), key=lambda item: -item["cost"])}


def spent(ws: Path, prices: dict | None = None) -> float:
    return monthly_usage(ws, prices)["total"]


def save(data: Path, req: dict) -> None:
    """設定画面から: {"quota": 月の枠のドル（0 か null で枠なし）} か {"quota_topup": true}（今月の枠を TOPUP_USD 足す）。"""
    import settings
    import yaml
    f = data / "profile.yaml"
    if req.get("quota_topup") is True:
        prof = (yaml.safe_load(f.read_text(encoding="utf-8")) or {}) if f.exists() else {}
        st = status(prof, 0)
        if not st:
            raise ValueError("先に月の枠を決めてください")
        settings.set_value(f, ["bridge_ai_quota", "extra_month"], settings.q(st["month"]))
        settings.set_value(f, ["bridge_ai_quota", "extra_usd"], f"{st['extra_usd'] + TOPUP_USD:g}")
        return
    v = req.get("quota")
    n = 0.0 if v in (None, "") else _num(v)
    if n is None or n > MAX_MONTHLY_USD:
        raise ValueError(f"0〜{MAX_MONTHLY_USD} のドルで指定してください")
    settings.set_value(f, ["bridge_ai_quota", "monthly_usd"], f"{n:g}")
