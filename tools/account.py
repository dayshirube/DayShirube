"""設定の「アカウント」（/api/account）。この PC を DayShirube のアカウントに結びつけ、今のプランを入口から読む。

- 結びつけ・外すは tools/remote.py の cloud_* の操作をそのまま使う（コードを出す・待つ・鍵を保管する・入口で取り消す）。
- プランは入口の /me（PC 用の鍵で）と /plans（値段の一覧）を読み、少しのあいだ覚える。
- 有料かどうかの判定は入口だけで行う。ここは表示のために読むだけ（本体は公開されるため）。
- 申し込み・支払いと解約は、ブラウザで入口の /billing（Stripe）を開く。カード番号は本体では扱わない。
docs/screens.md の「設定」・docs/commands.md の「DayShirube Cloud でつなぐ」。
"""
from __future__ import annotations

import developer_profile
import hashlib
import json
import re
import time
import urllib.error
from pathlib import Path

ME_TTL = 60
WORK_JOBS_TTL = 300
PLANS_TTL = 600
# 入口に届かないときも使い方は比較できる。月額と受付の可否は入口からだけ受け取る。
OFFLINE_PLANS = [
    {"id": "free", "name": "無料", "price": 0, "features": ["全機能・全パック", "AI は自分の契約（Claude・Codex など）"]},
    {"id": "ai", "name": "DayShirube AI", "price": None, "features": ["AI を契約しなくても使える"]},
    {"id": "cloud", "name": "Cloud", "price": None, "features": ["スマホから今日・タスク・メモ・チャット", "データは PC に置いたまま"]},
    {"id": "set", "name": "AI ＋ Cloud", "price": None, "features": ["DayShirube AI と Cloud の両方"]},
]
_CACHE: dict[str, tuple] = {}


def _prefs(ws: Path) -> dict:
    import yaml
    try:
        return (yaml.safe_load((ws / "data" / "profile.yaml").read_text(encoding="utf-8")) or {}).get("preferences") or {}
    except (OSError, ValueError):
        return {}


def cloud_url(ws: Path) -> str:
    """使う入口: つないだ入口 → profile.yaml の preferences.cloud_url → 既定（cloud_link.DEFAULT_URL）。"""
    import cloud_link
    conf = cloud_link.load(ws) or {}
    return cloud_link.norm_url(conf.get("url") or str(_prefs(ws).get("cloud_url") or "") or cloud_link.DEFAULT_URL)


def _cached(key: str, ident: str, ttl: int, fetch):
    hit = _CACHE.get(key)
    if hit and hit[0] == ident and hit[1] > time.time():
        return hit[2]
    value = fetch()
    _CACHE[key] = (ident, time.time() + ttl, value)
    return value


def clear() -> None:
    _CACHE.clear()


def work_jobs(ws: Path) -> bool:
    """Whether this account may hand work over (tools/work_job_desk.py)."""
    return _may(ws, "work_jobs")


def watch_projects(ws: Path) -> bool:
    """Whether DayShirube AI may watch the records of several projects (tools/work_compare.py)."""
    return _may(ws, "watch_projects")


def _may(ws: Path, name: str) -> bool:
    """What the gateway offers this account. Asked whenever a task opens, so the answer is kept for a while."""
    import cloud_link
    conf = cloud_link.load(ws)
    if not conf:
        return False
    ident = hashlib.sha256((cloud_link.norm_url(conf["url"]) + "\0" + conf["token"]).encode()).hexdigest()

    def ask() -> bool:
        try:
            return _cached("me", ident, ME_TTL, lambda: cloud_link.me(conf)).get(name) is True
        except (OSError, ValueError):   # includes a refused key and no connection
            return False
    return _cached(name, ident, WORK_JOBS_TTL, ask)


def _plans(url: str) -> dict:
    import cloud_link

    return _cached("plans", url, PLANS_TTL, lambda: cloud_link.plans(url))


def public_plans(ws: Path) -> dict:
    """Read public prices without sending a PC key or looking up a subscription."""
    try:
        plans = _plans(cloud_url(ws))
    except (OSError, ValueError):
        plans = {}
    return {"plans": plans.get("plans") or OFFLINE_PLANS, "test": bool(plans.get("test")),
            "billing": plans.get("billing") is True}


def trial_usage(ws: Path) -> dict:
    """試用枠は開いた時点の全PC合計を入口から読む。画面には割合・回数・期限を返す。"""
    import cloud_link
    conf = cloud_link.load(ws)
    if not conf:
        return {"state": "unlinked"}
    try:
        data = cloud_link.ai_usage(conf)
        if data.get("open") is False:   # 入口が無料枠を閉じている（公開前など）
            return {"state": "closed"}
        limit, left, reserved, days = (data[k] for k in ("limit_microusd", "remaining_microusd", "reserved_microusd", "days"))
        expires = data["expires_at"]
        if not all(type(n) is int and n >= 0 for n in (limit, left, reserved, days)) or left > limit:
            raise ValueError("invalid allowance")
        if expires is not None and (type(expires) is not int or expires <= 0):
            raise ValueError("invalid expiry")
        groups = []
        for operation, purpose in (("first_chat", "answer"), ("morning_plan", "morning"), ("next_task", "next")):
            row = data["groups"].get(operation, {})
            count = row.get("count", 0)
            if type(count) is not int or count < 0:
                raise ValueError("invalid count")
            if count:
                groups.append({"purpose": purpose, "count": count})
        expired = bool(expires is not None and expires <= time.time())
        return {"state": "expired" if expired else "ready", "remaining_pct": left * 100 / limit if limit and not expired else 0,
                "reserved": reserved > 0, "days": days, "expires_at": expires, "groups": groups}
    except urllib.error.HTTPError as exc:
        with exc:
            if exc.code in (401, 403):
                try:
                    reason = json.loads(exc.read(1024))
                except (OSError, ValueError):
                    reason = {}
                reason = reason.get("error") if isinstance(reason, dict) else None
                if exc.code == 403 and reason == "trial_consent_required":
                    return {"state": "consent_required", "consent_url": cloud_link.browser_url(cloud_link.norm_url(conf["url"])) + cloud_link.TRIAL_CONSENT_PATH}
                # 旧入口は未対応の /api/* にも汎用のログイン要求を返す。
                if exc.code == 401 and reason != "invalid_pc_key":
                    return {"state": "unavailable"}
        return {"state": {401: "key_invalid", 403: "not_invited"}.get(exc.code, "unavailable")}
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        return {"state": "unavailable"}


def trial_open(ws: Path, wait: float = 2) -> bool:
    """Whether the free trial can be used now. Unknown counts as closed; a slow cloud never holds the caller longer than `wait`."""
    import threading

    import cloud_link
    conf = cloud_link.load(ws)
    if not conf:
        return False
    ident = str(conf["url"])
    hit = _CACHE.get("trial_open")
    if hit and hit[0] == ident and hit[1] > time.time():
        return hit[2]

    def check() -> None:
        state = trial_usage(ws)["state"]
        ttl = 30 if state == "unavailable" else PLANS_TTL
        _CACHE["trial_open"] = (ident, time.time() + ttl, state in ("ready", "expired", "consent_required"))

    worker = threading.Thread(target=check, daemon=True)
    worker.start()
    worker.join(wait)
    hit = _CACHE.get("trial_open")
    return bool(hit and hit[0] == ident and hit[2])


def _amounts(data, fields: tuple[str, ...], minimum: int = 0) -> dict | None:
    """入口が返した整数だけを画面に渡す。欠けた金額を残高ゼロとして扱わない。"""
    if not isinstance(data, dict):
        return None
    if any(type(data.get(k)) is not int or not minimum <= data[k] <= 2**53 - 1 for k in fields):
        return None
    return {k: data[k] for k in fields}


def _ai_balance(me: dict, url: str) -> dict:
    if me.get("status") in ("past_due", "incomplete", "unpaid"):
        return {"ai_usage_source": "payment_required", "allowance": None, "topup": None, "topup_url": None}
    source = me.get("allowance")
    balance = _amounts(source, ("included_microusd", "included_remaining_microusd", "purchased_remaining_microusd"))
    if balance is not None:
        end = source.get("period_end")
        if balance["included_remaining_microusd"] > balance["included_microusd"] or (
                end is not None and (type(end) is not int or not 0 < end <= 253402300799)):
            balance = None
        else:
            balance["period_end"] = end
            # 追加購入分のうち次に失効する日時（購入から6か月）。古い入口は返さない。
            expiry = source.get("purchased_next_expiry")
            if type(expiry) is int and 0 < expiry <= 253402300799:
                balance["purchased_next_expiry"] = expiry
    offer = None
    if balance is not None and me.get("ai") is True and me.get("active") is True and me.get("billing") is True:
        offer = _amounts(me.get("topup"), ("price_jpy", "credit_microusd"), minimum=1)
    # 契約残高を扱う入口は、残高を取得できない場合にも allowance キーを返す。
    # それ以前の入口では、AI契約を持つ招待者の呼び出しも試用枠を使う。
    source_name = "plan" if me.get("ai") is True and "allowance" in me else "trial"
    return {"ai_usage_source": source_name, "allowance": balance, "topup": offer,
            "topup_url": url + "/billing#ai-topup" if offer else None}


def _connection(conf: dict) -> str:
    import cloud_link
    url = cloud_link.norm_url(conf["url"])
    return hashlib.sha256((url + "\0" + str(conf.get("key_id") or conf.get("user") or "")).encode()).hexdigest()


def status(ws: Path, *, refresh_plan: bool = False) -> dict:
    """画面に出す状態。鍵の値は返さない。入口に届かなくても、分かる範囲で返す（warning に理由）。"""
    import cloud_link
    import remote
    conf = cloud_link.load(ws) or {}
    url = cloud_url(ws)
    web = cloud_link.browser_url(url)
    out: dict = {"developer": developer_profile.read(ws), "cloud_url": web, "cloud_default": web == cloud_link.norm_url(cloud_link.DEFAULT_URL),
                 "linked": bool(conf), "email": None, "plan": None, "plans": OFFLINE_PLANS,
                 "billing": False, "test": False, "warning": "", "key_invalid": False,
                 "allowance": None, "topup": None, "topup_url": None,
                 "billing_url": web + "/billing", "keys_url": web + "/link/keys", "pairing": None}
    if conf:
        expires = conf.get("key_expires")
        key_id = conf.get("key_id")
        # Opaque UI identity, also works when the gateway withholds the email.
        out["connection"] = _connection(conf)
        out["key_id"] = key_id[:8] if isinstance(key_id, str) else None
        out["key_expires"] = expires if isinstance(expires, int) else None
        if isinstance(expires, int) and expires <= time.time():
            out["key_invalid"] = True
        else:
            try:
                ident = hashlib.sha256((url + "\0" + conf["token"]).encode()).hexdigest()
                if refresh_plan:
                    _CACHE.pop("me", None)
                me = _cached("me", ident, ME_TTL, lambda: cloud_link.me(conf))
                out.update(_ai_balance(me, web))
                out["desktop"] = me.get("desktop_account") == 1
                tag = me.get("account_tag")
                if out["desktop"] and isinstance(tag, str) and re.fullmatch(r"[0-9a-f]{24}", tag):
                    out["billing_url"] += "?account=" + tag
                    out["close_url"] = web + "/account/delete?account=" + tag
                    if out["topup_url"]:
                        out["topup_url"] = out["billing_url"] + "#ai-topup"
                if "cloud_access" in me:
                    out["cloud_access"] = me["cloud_access"] if isinstance(me["cloud_access"], bool) else None
                out.update(email=me.get("email") or None, billing=bool(me.get("billing")), test=bool(me.get("test")),
                           plan={k: me.get(k) for k in ("plan", "plan_name", "active", "status", "period_end", "cancel_at", "ai", "cloud")})
                # Where the account was first used: "phone" (the phone-only AI or the app), "pc" or "web".
                out["signup"] = me.get("signup") if me.get("signup") in ("phone", "pc", "web") else ""
            except PermissionError:
                out["key_invalid"] = True
            except (OSError, ValueError, urllib.error.URLError) as exc:
                out["warning"] = f"入口に届きません（{str(exc)[:80]}）"
    try:
        p = _plans(url)
        if p.get("support_inbox") is True:
            out["support_url"] = web + "/support"
        out["plans"] = p.get("plans") or OFFLINE_PLANS
        out["billing"] = out["billing"] or bool(p.get("billing"))
        out["test"] = out["test"] or bool(p.get("test"))
    except (OSError, ValueError, urllib.error.URLError) as exc:
        out["warning"] = out["warning"] or f"入口に届きません（{str(exc)[:80]}）"
    pend = remote.get_pairing(ws)
    if pend:
        out["pairing"] = {"code": pend["code"], "expires": pend["expires"],
                          "verify_url": cloud_link.browser_url(pend["verify_url"]),
                          "url": cloud_link.browser_url(pend.get("url") or url)}
    prefs = remote._prefs(ws)
    out["mobile"] = bool(prefs["remote"] and prefs["remote_cloud"])
    return out


def _desktop(ws: Path, req: dict) -> dict:
    """Only permit these three operations. The Cloud rechecks the PC on each call."""
    import cloud_link
    conf = cloud_link.load(ws)
    if not conf or (req.get("connection") and req["connection"] != _connection(conf)):
        raise ValueError("つなぎ直してください。")
    op = req.get("op")
    if op not in ("devices", "disclosure", "agree"):
        raise ValueError("操作を確認してください。")
    body = {"op": op}
    if op == "agree":
        if req.get("agree") is not True:
            raise ValueError("同意内容を確認してください。")
        body.update(agree=True, confirm=req.get("confirm"), version=req.get("version"))
    try:
        data = cloud_link._post(cloud_link.norm_url(conf["url"]) + "/link/desktop",
                                body, token=conf["token"], timeout=10)
    except (OSError, ValueError) as exc:
        raise ValueError("確認できませんでした。画面を開き直してください。") from exc
    if op == "devices" and isinstance(data.get("devices"), list):
        rows = [{"id": k["id"], "expires": k["expires"], "current": k.get("current") is True}
                for k in data["devices"] if isinstance(k, dict) and isinstance(k.get("id"), str)
                and re.fullmatch(r"[0-9a-f]{32}", k["id"]) and type(k.get("expires")) is int]
        if rows and rows[0]["current"] and rows[0]["id"] == conf.get("key_id"):
            return {"devices": rows}
    if op == "disclosure" and all(isinstance(data.get(k), str) and data[k] for k in ("html", "confirm", "version")):
        return {k: data[k] for k in ("html", "confirm", "version")}
    if op == "agree" and data.get("agreed") is True:
        clear()
        return {"agreed": True}
    raise ValueError("確認できませんでした。画面を開き直してください。")


def action(ws: Path, req: dict) -> dict:
    """{"action": "connect" | "poll" | "cancel" | "disconnect" | "refresh"}。結果と新しい状態を返す。"""
    import remote
    act = req.get("action")
    port = int(req.get("serve_port") or 8765)
    if act == "desktop":
        return _desktop(ws, req)
    if act == "support":
        import support_chat
        return support_chat.request(ws, req)
    if act == "connect":
        import cloud_link
        url = str(req.get("url") or "").strip()
        if url:   # 「接続先を変える」で選んだ入口は覚えておく（外したあとや別の画面でも同じ入口を見せる）
            import settings
            settings.set_value(ws / "data" / "profile.yaml", ["preferences", "cloud_url"], json.dumps(cloud_link.norm_url(url)))
        try:
            remote.action(ws, {"action": "cloud_start", "url": url or cloud_url(ws), "new": bool(req.get("new")),
                               "enable_mobile": False, "serve_port": port})
        except cloud_link.Busy as exc:
            return {"account": status(ws), "retry_after": exc.retry_after}
        st = status(ws)
        return {"account": st, "open": (st["pairing"] or {}).get("verify_url")}
    if act == "poll":
        r = remote.action(ws, {"action": "cloud_poll", "serve_port": port})
        if r.get("cloud_result") == "ok":
            clear()
        return {"account": status(ws), "result": r.get("cloud_result")}
    if act == "cancel":
        remote.action(ws, {"action": "cloud_cancel", "serve_port": port})
    elif act == "disconnect":
        if req.get("connection"):
            import cloud_link
            conf = cloud_link.load(ws)
            if not conf or req["connection"] != _connection(conf):
                raise ValueError("つなぎ直してください。")
        remote.action(ws, {"action": "cloud_forget", "serve_port": port})
        clear()
    elif act == "developer":
        developer_profile.save(ws, req)
    elif act == "refresh":
        clear()
    else:
        raise ValueError("action を指定してください（connect・poll・cancel・disconnect・refresh）")
    return {"account": status(ws)}
