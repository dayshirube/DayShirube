#!/usr/bin/env python3
"""スマホへの通知（Web Push）。PC の入口（tools/remote.py）が、登録したスマホに決めた時刻に知らせを送る。

  - 送るのは**中身の無いプッシュ**だけ。Apple・Google などの配信サーバーには、文面もタスク名も渡さない。
    受け取ったスマホの service worker（app/sw.js）が、入口の /api/push/pending から文面を取りに来て表示する。
  - 送り主の証明（VAPID）は P-256 の ES256 署名。暗号のライブラリに頼らず、標準の Python だけで計算する。
  - DayShirube のスマホアプリ（iOS）には Web Push が届かないので、tools/apppush.py が文面を暗号化して DayShirube Cloud 経由で APNs に送る（登録は同じ push_subs.json。kind: apns）。
  - パックは窓口 notify.at（スマホは js/mobile/pack.js・PC は js/features/pack-notify.js）で「この時刻に知らせて」を予約し、同じ tag で予約し直す・取り消す。

置き場（PC ごと。同期しない）: <ワークスペース>/.bridge/remote/push_*.json

  python3 tools/webpush.py key          スマホの登録に使う公開鍵（無ければ作る）
  python3 tools/webpush.py subs         登録したスマホの一覧（送り先の URL は出さない）
  python3 tools/webpush.py queue        予約している知らせ
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import secrets
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlparse

import server_text

# 送り先に使ってよい配信サーバー（ほかの宛先に PC から送らせない）
PUSH_HOSTS = ("fcm.googleapis.com", "push.apple.com", "push.services.mozilla.com", "notify.windows.com")
SUBJECT = "https://dayshirube.com/"     # VAPID の sub（Apple は URL か mailto が要る）
MAX_QUEUE = 40
MAX_SUBS = 10
LATE_DROP = 10 * 60                     # PC が眠っていて、この秒数より遅れた予約は送らずに捨てる
GRACE = 2                               # 画面で一時停止した直後など、取り消しが追いつくよう少し待つ
_LOCK = threading.RLock()


# ================= P-256（secp256r1）と ES256 =================
P = 2**256 - 2**224 + 2**192 + 2**96 - 1
N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551
A = P - 3
G = (0x6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296,
     0x4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5)


def _add(p1, p2):
    if p1 is None:
        return p2
    if p2 is None:
        return p1
    (x1, y1), (x2, y2) = p1, p2
    if x1 == x2:
        if (y1 + y2) % P == 0:
            return None
        lam = (3 * x1 * x1 + A) * pow(2 * y1, -1, P) % P
    else:
        lam = (y2 - y1) * pow(x2 - x1, -1, P) % P
    x3 = (lam * lam - x1 - x2) % P
    return x3, (lam * (x1 - x3) - y1) % P


def _mul(k: int, pt=G):
    out, add = None, pt
    while k:
        if k & 1:
            out = _add(out, add)
        add = _add(add, add)
        k >>= 1
    return out


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def public_bytes(d: int) -> bytes:
    x, y = _mul(d)
    return b"\x04" + x.to_bytes(32, "big") + y.to_bytes(32, "big")


def sign(d: int, msg: bytes) -> bytes:
    """ES256 の署名（r‖s の 64 バイト）。"""
    z = int.from_bytes(hashlib.sha256(msg).digest(), "big")
    while True:
        k = secrets.randbelow(N - 1) + 1
        r = _mul(k)[0] % N
        s = pow(k, -1, N) * (z + r * d) % N
        if r and s:
            return r.to_bytes(32, "big") + s.to_bytes(32, "big")


def vapid_header(d: int, endpoint: str, now: float | None = None) -> str:
    u = urlparse(endpoint)
    head = _b64(json.dumps({"typ": "JWT", "alg": "ES256"}, separators=(",", ":")).encode())
    body = _b64(json.dumps({"aud": f"{u.scheme}://{u.netloc}", "exp": int((now or time.time()) + 12 * 3600), "sub": SUBJECT},
                           separators=(",", ":")).encode())
    token = f"{head}.{body}"
    return f"vapid t={token}.{_b64(sign(d, token.encode()))}, k={_b64(public_bytes(d))}"


# ================= 置き場 =================
def _dir(ws: Path) -> Path:
    p = ws / ".bridge" / "remote"
    p.mkdir(parents=True, exist_ok=True)
    return p


def _load(f: Path, default):
    try:
        return json.loads(f.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def _save(f: Path, v) -> None:
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(v, ensure_ascii=False, indent=1), encoding="utf-8")
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    tmp.replace(f)


def _key(ws: Path) -> int:
    with _LOCK:
        f = _dir(ws) / "push_vapid.json"
        v = _load(f, None)
        if not v or not v.get("d"):
            v = {"d": format(secrets.randbelow(N - 1) + 1, "x"), "created": int(time.time())}
            _save(f, v)
        return int(v["d"], 16)


def public_key(ws: Path) -> str:
    """スマホの pushManager.subscribe に渡す公開鍵（base64url）。"""
    return _b64(public_bytes(_key(ws)))


def endpoint_ok(endpoint) -> bool:
    if not isinstance(endpoint, str) or len(endpoint) > 1000:
        return False
    u = urlparse(endpoint)
    host = (u.hostname or "").lower()
    return u.scheme == "https" and not u.port and any(host == h or host.endswith("." + h) for h in PUSH_HOSTS)


# ================= 登録 =================
def subscribe(ws: Path, device: str, endpoint: str) -> bool:
    if not endpoint_ok(endpoint) or not device:
        return False
    with _LOCK:
        f = _dir(ws) / "push_subs.json"
        subs = [s for s in _load(f, []) if s.get("device") != device and s.get("endpoint") != endpoint]
        subs.append({"id": secrets.token_hex(6), "device": device, "endpoint": endpoint, "created": int(time.time())})
        _save(f, subs[-MAX_SUBS:])
    return True


def unsubscribe(ws: Path, device: str) -> int:
    with _LOCK:
        f = _dir(ws) / "push_subs.json"
        subs = _load(f, [])
        keep = [s for s in subs if s.get("device") != device]
        _save(f, keep)
    return len(subs) - len(keep)


def subscribe_app(ws: Path, device: str, body: dict) -> bool:
    """The DayShirube mobile app (tools/apppush.py): APNs token and the app's own encryption key."""
    import apppush
    sub = apppush.parse_subscription(body)
    if not sub or not device:
        return False
    with _LOCK:
        f = _dir(ws) / "push_subs.json"
        subs = [s for s in _load(f, []) if s.get("device") != device and s.get("token") != sub["token"]]
        subs.append({"id": secrets.token_hex(6), "device": device, **sub, "created": int(time.time())})
        _save(f, subs[-MAX_SUBS:])
    return True


def subscribed(ws: Path, device: str) -> bool:
    import apppush
    return any(s.get("device") == device and (s.get("kind") != "apns" or apppush.agreed(s))
               for s in _load(_dir(ws) / "push_subs.json", []))


def any_subscribed(ws: Path) -> bool:
    import apppush
    return any(s.get("kind") != "apns" or apppush.agreed(s) for s in _load(_dir(ws) / "push_subs.json", []))


def drop_devices(ws: Path, keep_devices: set[str]) -> None:
    """端末の登録を外したら、その端末への通知もやめる。"""
    with _LOCK:
        f = _dir(ws) / "push_subs.json"
        subs = _load(f, [])
        keep = [s for s in subs if s.get("device") in keep_devices]
        if len(keep) != len(subs):
            _save(f, keep)


# ================= 予約 =================
def _clean(text, limit: int) -> str:
    return " ".join(str(text or "").split())[:limit]


def schedule(ws: Path, tag: str, at, title: str = "", body: str = "", url: str = "m.html") -> bool:
    """tag の知らせを at（ミリ秒）に予約する。at が None なら取り消す。同じ tag は置き換える。
    ただし時刻が来た分は置き換えずに送る（PC の画面を点けたまま離れていても、画面が次の区切りへ進めた拍子に消さない）。"""
    tag = _clean(tag, 80)
    if not tag:
        return False
    with _LOCK:
        f = _dir(ws) / "push_queue.json"
        due = time.time()
        q = [x for x in _load(f, []) if x.get("tag") != tag or x.get("at", 0) <= due]
        if at is not None:
            try:
                sec = float(at) / 1000
            except (TypeError, ValueError):
                return False
            now = time.time()
            if not (now - 60 <= sec <= now + 24 * 3600):
                return False
            q.append({"tag": tag, "at": sec, "title": _clean(title, 80) or "DayShirube", "body": _clean(body, 200),
                      "url": url if isinstance(url, str) and url.startswith("m.html") and len(url) < 200 else "m.html"})
            q = sorted(q, key=lambda x: x["at"])[:MAX_QUEUE]
        _save(f, q)
    return True


def queue(ws: Path) -> list[dict]:
    return _load(_dir(ws) / "push_queue.json", [])


# ================= 送る =================
def _http_send(endpoint: str, headers: dict) -> int:
    req = urllib.request.Request(endpoint, data=b"", method="POST", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status
    except urllib.error.HTTPError as ex:
        return ex.code


def _deliver(ws: Path, msg: dict, send=_http_send, devices: set[str] | None = None, app_send=None,
             *, replace_pending=False) -> int:
    """登録したスマホ（devices を渡せばその端末だけ）に送る。届けた数を返す。
    ブラウザ（Web Push）には中身の無いプッシュ、スマホアプリには暗号化した文面（tools/apppush.py）。"""
    import apppush
    d = _key(ws)
    subs = [s for s in _load(_dir(ws) / "push_subs.json", []) if devices is None or s.get("device") in devices]
    apps = [s for s in subs if s.get("kind") == "apns" and apppush.agreed(s)]
    sent, gone = apppush.send(ws, apps, msg, app_send) if apps else (0, set())
    for s in subs:
        if s.get("kind") == "apns":
            continue
        if not endpoint_ok(s.get("endpoint")):
            gone.add(s["id"])
            continue
        # 文面は端末ごとの受け取り箱に置き、スマホが取りに来る
        with _LOCK:
            f = _dir(ws) / "push_inbox.json"
            box = _load(f, {})
            items = [x for x in box.get(s["device"], []) if time.time() - x.get("sent", 0) < 3600
                     and not (replace_pending and x.get("tag") == msg["tag"])][-9:]
            items.append({**{k: msg[k] for k in ("title", "body", "url", "tag")}, "sent": time.time()})
            box[s["device"]] = items
            _save(f, box)
        try:
            code = send(s["endpoint"], {"TTL": "600", "Urgency": "high", "Topic": _b64(hashlib.sha256(msg["tag"].encode()).digest()[:24]),
                                        "Authorization": vapid_header(d, s["endpoint"]), "Content-Length": "0"})
        except OSError:
            continue
        if code in (404, 410):          # スマホ側で通知をやめた・登録が古い
            gone.add(s["id"])
        elif 200 <= code < 300:
            sent += 1
    if gone:
        with _LOCK:
            f = _dir(ws) / "push_subs.json"
            _save(f, [s for s in _load(f, []) if s["id"] not in gone])
    return sent


def tick(ws: Path, now: float | None = None, send=_http_send) -> int:
    """時刻が来た予約を送る（serve の中で数秒おき。tools/remote.py の run_in_serve）。"""
    now = now or time.time()
    with _LOCK:
        f = _dir(ws) / "push_queue.json"
        q = _load(f, [])
        due = [x for x in q if x["at"] + GRACE <= now]
        if not due:
            return 0
        _save(f, [x for x in q if x["at"] + GRACE > now])
    if not _load(_dir(ws) / "push_subs.json", []):
        return 0
    # The desktop and phone brokers prefix each scheduled tag with its owner.
    import packs
    active = {p["id"] for p in packs.enabled_packs(ws)}
    return sum(_deliver(ws, x, send) for x in due if now - x["at"] <= LATE_DROP
               and (":" not in x["tag"] or x["tag"].partition(":")[0] in active))


AI_TITLES = {
    "approval": "PC の AI が承認を待っています",
    "done": "PC の AI の作業が完了しました",
    "failed": "PC の AI が作業を完了できませんでした",
    "stopped": "PC の AI の作業が停止しました",
}


def chat(ws: Path, tag: str, state: str, session: str) -> int:
    """A chat on this PC needs the person (tools/phone_waiting.py). Opens that chat, on every subscribed phone."""
    language = server_text.workspace_language(ws)
    return _deliver(ws, {"tag": tag, "title": server_text.say(language, AI_TITLES[state]), "body": server_text.say(language, "タップして会話を開きます。"),
                         "url": "m.html#pc-chat=" + session if session else "m.html#pc-waiting"},
                    send=_http_send, replace_pending=True)


def phone_ai(ws: Path, device: str, tag: str, state: str, *, notice: str | None = None) -> int:
    """Keep the lock screen generic and recheck the target subscription at delivery."""
    language = server_text.workspace_language(ws)
    title = server_text.say(language, AI_TITLES[state])
    url = "m.html"
    body = "［PC の AI に依頼］で確認してください。"
    if notice:
        url += ("#pc-approval=" if state == "approval" else "#pc-result=") + notice
        body = "タップして操作を確認してください。" if state == "approval" else "タップして作業結果を確認してください。"
    return _deliver(ws, {"tag": tag, "title": title, "url": url, "body": server_text.say(language, body)},
                    send=_http_send, devices={device}, replace_pending=True)


def test(ws: Path, device: str, send=_http_send) -> int:
    return _deliver(ws, {"tag": "test", "title": "DayShirube", "body": server_text.say(server_text.workspace_language(ws), "このスマホに通知が届きます"), "url": "m.html"}, send, {device})


def pending(ws: Path, device: str) -> list[dict]:
    """スマホの service worker が取りに来る文面（渡したら消す）。"""
    with _LOCK:
        f = _dir(ws) / "push_inbox.json"
        box = _load(f, {})
        items = [x for x in box.pop(device, []) if time.time() - x.get("sent", 0) < 3600]
        _save(f, box)
    return [{k: x.get(k, "") for k in ("title", "body", "url", "tag")} for x in items]


def main() -> int:
    ws = Path(os.environ.get("BRIDGE_HOME") or Path.cwd())
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "key":
        print(public_key(ws))
    elif cmd == "subs":
        for s in _load(_dir(ws) / "push_subs.json", []):
            where = f"app ({s.get('env')})" if s.get("kind") == "apns" else urlparse(s["endpoint"]).hostname
            print(s["id"], s["device"], where, time.strftime("%Y-%m-%d %H:%M", time.localtime(s["created"])))
    elif cmd == "queue":
        for x in queue(ws):
            print(time.strftime("%H:%M:%S", time.localtime(x["at"])), x["tag"], x["title"])
    else:
        print(__doc__)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
