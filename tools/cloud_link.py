#!/usr/bin/env python3
"""PC から DayShirube Cloud の入口に WebSocket でつなぎっぱなしにし、スマホからの依頼をスマホの入口（tools/remote.py）に渡す。

入口（Container Apps。bridge-cloud の gateway/）が線を受け持つ（前に使っていた Azure Relay は PC 1台ごとに固定費がかかるため置き換えた）。
WebSocket と依頼の受け渡しの部品は relay_link.py のものを使う。

結びつけ（設定の「アカウント」→［アカウントにつなぐ］。tools/account.py）:
  1. 入口に POST /link/start → 8桁の確認コードと、受け取り用の合言葉と、コード入りの URL（/link?code=…）
  2. その URL をブラウザで開き、メールのコードでログインして［この PC をつなぐ］を押す
  3. POST /link/poll で待つと PC 用の鍵が返る → 入口の URL と一緒に秘密の保管庫（SECRET）に入れる
つなぐ（スマホから開く。設定の「スマホ」）: wss://<入口>/link/ws に Authorization: Bearer <PC 用の鍵>。切れたらつなぎ直す。
プラン: GET /me（PC 用の鍵で）・GET /plans（だれでも）。有料かどうかの判定は入口だけで行い、PC は表示するだけ。
"""
from __future__ import annotations

import json
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import relay_link  # noqa: E402

DEFAULT_URL = "https://app.dayshirube.com"   # 入口の既定。profile.yaml の preferences.cloud_url で変えられる（試しの環境など）
TRIAL_CONSENT_PATH = "/ai/trial/consent"
SECRET = "dayshirube-cloud"   # 秘密の保管庫: 入口の URL、PC 用の鍵とその識別子・期限
REVOKE_ERROR = "入口で PC の鍵の取り消しを確認できません。入口につながることを確認して、もう一度お試しください"


def _vault(ws: Path):
    import secrets_vault
    return secrets_vault


def load(ws: Path) -> dict | None:
    v = (_vault(ws).load(ws / "data").get(SECRET) or {}).get("value")
    try:
        d = json.loads(v) if v else None
    except ValueError:
        return None
    return d if isinstance(d, dict) and d.get("url") and d.get("token") else None


def forget(ws: Path) -> None:
    conf = load(ws)
    if not conf:
        return
    try:
        result = _post(norm_url(conf["url"]) + "/link/revoke", {}, token=conf["token"])
    except (OSError, ValueError) as exc:
        raise ValueError(REVOKE_ERROR) from exc
    if result.get("revoked") is not True:
        raise ValueError(REVOKE_ERROR)
    _vault(ws).action(ws / "data", {"action": "delete", "name": SECRET})


def _post(url: str, body: dict, *, token: str | None = None, timeout: float = 20,
          request_id: str | None = None) -> dict:
    r = urllib.request.Request(url, data=json.dumps(body, ensure_ascii=False).encode(), headers={"Content-Type": "application/json"}, method="POST")
    if token:
        r.add_unredirected_header("Authorization", f"Bearer {token}")
    if request_id:
        r.add_unredirected_header("Idempotency-Key", request_id)
    with urllib.request.urlopen(r, timeout=timeout) as res:
        result = json.loads(res.read() or b"{}")
    return result if isinstance(result, dict) else {}


def _get(url: str, *, token: str | None = None, timeout: float = 10) -> dict:
    r = urllib.request.Request(url, headers={"Accept": "application/json"})
    if token:
        r.add_unredirected_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(r, timeout=timeout) as res:
        result = json.loads(res.read() or b"{}")
    return result if isinstance(result, dict) else {}


class Unavailable(RuntimeError):
    """入口か AI が一時的に答えられない（502・503）。送り直せば通ることがある。"""


class Unsupported(RuntimeError):
    """入口がまだその操作を知らない（古い版の入口）。"""


class JobTooLong(RuntimeError):
    """One handed-over job (tools/work_job.py) would cost more than a single job may."""


def ask_ai(conf: dict, operation: str, prompt: str, *, request_id: str | None = None, timeout: float | None = None, **fields) -> dict:
    body = {"operation": operation, "input": prompt, **fields}
    request_id = str(uuid.UUID(str(request_id))) if request_id else str(uuid.uuid4())
    try:
        # agent_step は入口が OpenAI を最大150秒待つ（長い日誌を書く1歩）
        return _post(norm_url(conf["url"]) + "/api/ai", body, token=conf["token"], timeout=timeout or (200 if operation in ("agent_step", "agent_step_fast") else 75),
                     request_id=request_id)
    except urllib.error.HTTPError as exc:
        if exc.code in (400, 403, 429):
            try:
                with exc:
                    detail = json.loads(exc.read(1024))
            except (ValueError, OSError):
                detail = {}
            reason = detail.get("error") if isinstance(detail, dict) else None
            if exc.code == 403 and reason == "trial_consent_required":
                raise RuntimeError("無料試用にはデータ送信への同意が必要です。設定の「プランと利用状況」（PC 接続版スマホは「設定 → アカウント → AI のデータ送信」）からご確認ください。") from None
            if exc.code == 403 and reason == "paid_plan_required":
                raise RuntimeError("仕事を任せる機能は、AI 付きの有料プランで使えます。設定の「アカウント」でプランを確認できます。") from None
            if exc.code == 429 and reason == "job_too_long":
                raise JobTooLong("資料が長く、1件で使える量を超えるため止めました。範囲を絞って頼み直してください。") from None
            if exc.code == 429 and reason == "trial_expired":
                raise RuntimeError("DayShirube AIの試用期間が終了しました。") from None
            if exc.code == 429 and reason == "quota_exceeded":
                raise RuntimeError("この依頼に必要なDayShirube AIの試用枠が足りません。") from None
            if exc.code == 429 and reason == "trial_not_open":
                raise RuntimeError("DayShirube AI は AI 付きの有料プランで利用できます。PC では「設定 → アカウント」でプランを確認するか、「設定 → AI」で契約済みの別の AI をつなげます。") from None
            if exc.code == 429 and reason == "trial_daily_limit":
                raise RuntimeError("今日は無料枠の受付が混み合っているため止めています。明日またお使いください（有料プランはこのまま使えます）。") from None
            if exc.code == 400 and reason == "invalid_operation":
                if operation == "agent_step_fast":
                    raise RuntimeError("この Cloud では高速を使えません。速度を標準に切り替えて送信してください。") from None
                raise Unsupported("この入口は道具つきの DayShirube AI にまだ対応していません。") from None
            if exc.code == 400 and reason == "input_too_large":
                raise RuntimeError("会話が長くなりすぎました。新しいチャットで続けてください。") from None
            if exc.code == 429 and reason == "turn_limit":
                raise RuntimeError("1つの依頼で使える量の上限に達したので止めました。続けるなら「続けて」と送ってください。") from None
            if exc.code == 429 and reason == "daily_limit":
                raise RuntimeError("今日の DayShirube AI の回数の上限に達しました。明日またお使いください。") from None
            if exc.code == 429 and reason == "paid_allowance_exceeded":
                raise RuntimeError("この依頼に必要なAI利用枠が足りません。設定の「プランと利用状況」で残高を確認してください。") from None
        else:
            exc.close()
        messages = {401: "設定のアカウントから、このPCをつなぎ直してください。",
                    402: "お支払いの確認が取れるまで DayShirube AI を一時停止しています。設定の「アカウント」でお支払いをご確認ください。",
                    403: "このアカウントはDayShirube AIの招待対象外です。",
                    409: "この依頼はすでに受け付けました。利用状況を確認してください。",
                    429: "DayShirube AIの利用上限に達しました。"}
        error = Unavailable if exc.code in (502, 503) else RuntimeError
        raise error(messages.get(exc.code, "DayShirube AIの入口から返答を受け取れませんでした。")) from None


def ai_usage(conf: dict) -> dict:
    return _get(norm_url(conf["url"]) + "/api/ai/usage", token=conf["token"])


def me(conf: dict) -> dict:
    """この PC が結びついたアカウントの今のプラン（入口の /me を PC 用の鍵で読む）。鍵が無効なら PermissionError。"""
    try:
        return _get(norm_url(conf["url"]) + "/me", token=conf["token"])
    except urllib.error.HTTPError as exc:
        if exc.code == 401:
            raise PermissionError("PC の鍵が無効です") from exc
        raise


def plans(url: str) -> dict:
    """プランと値段の一覧（入口の /plans。ログイン不要）。"""
    return _get(norm_url(url) + "/plans")


# Only browser navigation uses these aliases. Keep API, vault and guest history identities unchanged.
_BROWSER_HOSTS = {
    "bridge-dev-gateway.happydesert-a2ea0aa9.japaneast.azurecontainerapps.io": "dev.dayshirube.com",
    "bridge-prod-gateway.calmcliff-db9080bf.japaneast.azurecontainerapps.io": "app.dayshirube.com",
}


def browser_url(url: str) -> str:
    """Use the official browser origin for a known gateway, preserving the entire route."""
    parts = urllib.parse.urlsplit(url)
    host = parts.netloc.lower().removesuffix(":443")
    if parts.scheme == "https" and host in _BROWSER_HOSTS:
        return parts._replace(netloc=_BROWSER_HOSTS[host]).geturl()
    return url


def norm_url(url: str) -> str:
    u = urllib.parse.urlparse((url or "").strip())
    local = u.hostname in ("127.0.0.1", "localhost") and u.scheme == "http"   # 手元で入口を試すときだけ
    if not (u.scheme == "https" or local) or not u.hostname:
        raise ValueError("入口の URL は https://… で入れてください")
    return f"{u.scheme}://{u.netloc}"


class Busy(RuntimeError):
    """入口が接続コードを出せない（429）。retry_after 秒たてば出せる。"""
    def __init__(self, retry_after: int):
        super().__init__("入口が混み合っています")
        self.retry_after = retry_after


def link_url(d: dict, *, new: bool = False) -> str:
    """ブラウザで開く URL。番号を付けておき、ブラウザでは確かめて押すだけにする（はじめての人は new=1 でアカウント作成から）。"""
    base = (d.get("verify_url") or d["url"] + "/link").split("?")[0]
    q = {"code": d["code"], **({"new": "1"} if new else {})}
    return browser_url(base) + "?" + urllib.parse.urlencode(q)


def start_pairing(url: str) -> dict:
    """入口にコードを出してもらう。{code, poll, verify_url, expires_in}。混んでいれば Busy。"""
    url = norm_url(url)
    try:
        d = _post(url + "/link/start", {})
    except urllib.error.HTTPError as exc:
        with exc:
            if exc.code != 429:
                raise
            try:
                wait = int(exc.headers.get("Retry-After") or 0)
            except ValueError:
                wait = 0
        raise Busy(min(max(wait, 5), 600)) from None
    if not d.get("code"):
        raise RuntimeError(d.get("error") or "入口がコードを出せませんでした")
    return {**d, "url": url}


def poll_pairing(ws: Path, url: str, poll: str) -> str:
    """結びついたら PC 用の鍵を保管庫に入れて "ok"。まだなら "pending"、期限切れなら "expired"。"""
    d = _post(norm_url(url) + "/link/poll", {"poll": poll})
    if d.get("status") == "ok" and d.get("token"):
        conf = {"url": norm_url(url), "token": d["token"], "user": d.get("user"),
                "key_id": d.get("key_id"), "key_expires": d.get("key_expires")}
        _vault(ws).action(ws / "data", {"action": "set", "name": SECRET, "value": json.dumps(conf),
                                        "note": "DayShirube Cloud の入口と PC 用の鍵（tools/cloud_link.py）"})
        return "ok"
    return str(d.get("status") or "unknown")


DRAIN_MAX = 90   # seconds a draining link may stay open after the new one is up


class CloudLink(relay_link.Link):
    """relay_link.Link の受け渡しを使い、DayShirube Cloud の入口につなぐ（大きな返事も同じ線で返す）。"""

    def __init__(self, conf: dict, gate_port: int, log=print):
        super().__init__(gate_port, log)
        self.conf = conf
        self.url = conf["url"] + "/m.html"
        self.key_rejected = False

    def _handle(self, req: dict, body: bytes, ws=None) -> None:
        try:   # answer on the link the request came in on (it may be draining while a new link is open)
            self._respond(ws or self.ctrl, req["id"], *self._forward(req, body))
        except Exception as ex:   # 1件の失敗で全体を止めない
            self.log(f"[cloud] 依頼の処理に失敗: {ex}")

    def _keepalive(self, ws) -> None:
        while not self.stop.wait(relay_link.PING_EVERY):
            if self.ctrl is not ws:
                return
            try:
                ws.send(b"", 9)
            except OSError:
                return

    def run_once(self) -> None:
        try:
            ws = relay_link.WS(self.conf["url"].replace("https://", "wss://", 1).replace("http://", "ws://", 1) + "/link/ws",
                               headers={"Authorization": f"Bearer {self.conf['token']}"})
        except relay_link.HandshakeError as exc:
            self.key_rejected = exc.status == "401"
            raise
        self.ctrl = ws
        self.key_rejected = False
        self.connected, self.error = True, ""
        self.log(f"[cloud] つなぎました: {self.conf['url']}")
        threading.Thread(target=self._keepalive, args=(ws,), daemon=True).start()
        draining = False
        try:
            draining = self._serve(ws, until_drain=True)
        finally:
            self.ctrl = None
            self.connected = False
            if draining:   # the gateway is stopping: reconnect now, keep this link only for answers still owed
                self.log("[cloud] 入口が入れ替わります。すぐにつなぎ直します")
                self.reconnect_now = True
                threading.Thread(target=self._finish_drain, args=(ws,), daemon=True).start()
            else:
                ws.close()

    def _serve(self, ws, until_drain: bool = False) -> bool:
        """Read requests from one link. Returns True when the gateway asked us to drain."""
        while not self.stop.is_set():
            op, data = ws.recv()
            if op != 1:
                continue
            msg = json.loads(data)
            if "request" in msg:
                req, body = self._read_request(ws, msg)
                threading.Thread(target=self._handle, args=(req, body, ws), daemon=True).start()
            elif "drain" in msg and until_drain:
                return True
        return False

    def _finish_drain(self, ws) -> None:
        """Keep a draining link open until the gateway closes it (it waits for our answers), at most DRAIN_MAX."""
        timer = threading.Timer(DRAIN_MAX, ws.close)
        timer.daemon = True
        timer.start()
        try:
            self._serve(ws)
        except (ConnectionError, OSError, ValueError):
            pass
        finally:
            timer.cancel()
            ws.close()


def start(ws_dir: Path, gate_port: int, log=print) -> CloudLink | None:
    conf = load(ws_dir)
    if not conf:
        return None
    link = CloudLink(conf, gate_port, log)
    threading.Thread(target=link.run, daemon=True).start()
    return link
