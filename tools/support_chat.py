"""PC の問い合わせ窓口。本人を示す鍵はローカルの保管庫から Gateway にだけ渡す。"""
import hashlib
import secrets
import threading
import urllib.error

import account
import cloud_link
import secrets_vault

_guest_lock = threading.Lock()


def request(ws, req):
    conf = cloud_link.load(ws)
    url = cloud_link.norm_url(conf["url"]) if conf else account.cloud_url(ws)
    guest_name = "support-guest-" + hashlib.sha256(url.encode()).hexdigest()[:16]
    scope = req.get("scope", "current")
    if scope not in ("current", "guest"):
        raise ValueError("問い合わせ履歴を選び直してください")
    with _guest_lock:
        guest = (secrets_vault.load(ws / "data").get(guest_name) or {}).get("value")
        linked = bool(conf) and scope == "current"
        if not linked and not guest:
            guest = secrets.token_urlsafe(24)
            secrets_vault.action(ws / "data", {"action": "set", "name": guest_name, "value": guest,
                                               "note": "この PC のゲスト問い合わせ履歴"})
    payload = {k: req[k] for k in ("op", "identity", "ticket", "nonce", "body", "subject", "category", "contact") if k in req}
    try:
        value = cloud_link._post(url + "/support/app", payload, token=conf["token"] if linked else "guest." + guest)
    except urllib.error.HTTPError as exc:
        if exc.code == 401 or exc.code == 403:
            raise ValueError("アカウントの接続を確認してください") from None
        if exc.code == 409:
            raise ValueError("利用者が変わりました。履歴を読み直してください") from None
        if exc.code == 429:
            raise ValueError("少し時間をおいてから送信してください") from None
        if exc.code == 400:
            raise ValueError("本文と補足情報の入力を確認してください") from None
        raise ValueError("問い合わせを開けません。接続先と通信状態を確認してください") from None
    except (OSError, ValueError):
        raise ValueError("問い合わせを開けません。接続先と通信状態を確認してください") from None
    if req.get("op") == "list":
        if not isinstance(value.get("tickets"), list) or not value.get("identity"):
            raise ValueError("この環境では問い合わせ窓口を利用できません。")
        value.update(account=linked, can_switch=bool(conf and guest))
    return value
