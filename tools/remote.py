#!/usr/bin/env python3
"""スマホから外で Bridge を開くための入口（docs/commands.md の「スマホから開く」）。

編集モードのサーバー（tasks.py serve。localhost だけ）には手を入れず、その前に置く小さな入口:
  - 端末ごとの鍵（クッキー）が無いと、ペアリングの画面しか返さない
  - 通すのはスマホの画面（m.html）と、それが使う API だけ（ALLOW_GET・_post_ok。資料は読むだけ: DOC_GET）
  - PC の画面も許可した端末（設定で端末ごとに。既定はオフ）は、PC の画面と API も通す。秘密の保管庫・端末の管理・
    PC でアプリを開く操作など（FULL_DENY）は通さず、チャットは外からは「おまかせ」にしない
  - 通すときは localhost の serve に、localhost からの依頼として渡す（Host・X-Focus を付け直す）

つなぎ方は2つ（どちらもこの入口に届く）:
  - Tailscale など: `tailscale serve --bg 8766` で、tailnet の中だけに HTTPS で出す（こちらのインフラが要らない）
  - DayShirube Cloud: PC から入口に外向きにつなぎ、届いた依頼を渡す（tools/cloud_link.py）

  python3 tools/remote.py serve [--port 8766] [--serve-port 8765] [--host 127.0.0.1]
  python3 tools/remote.py pair                    使い捨てのコード（10分・5回まで）を出す。スマホの画面で入れると端末が登録される
  python3 tools/remote.py devices                 登録した端末の一覧
  python3 tools/remote.py revoke <端末ID|all>     端末の鍵を無効にする

鍵とコードはハッシュだけを <ワークスペース>/.bridge/remote/ に置く（PC ごと。同期しない）。
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import hmac
import http.client
import io
import json
import os
import re
import secrets
import shutil
import socket
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlparse

COOKIE = "bridge_device"
PAIR_TTL = 600          # コードの有効時間（秒）
PAIR_TRIES = 5          # コードを間違えてよい回数（超えたらコードを捨てる）
REVIEW_FILE = "review_pair.json"   # reusable code for app review (review_code)
REVIEW_TRIES = 30       # wrong codes in total before the review code is dropped
MAX_BODY = 1_000_000
MAX_CHAT_BODY = 36_000_000   # 登録した端末のチャットだけ（画像は1回に5枚・1枚5MB まで。base64 で約4/3倍）
MAX_FILE_BODY = 30 * 1024 * 1024   # 登録した端末のファイルの添付（/api/chat-file。tools/chat_files.py の MAX_BYTES と同じ）
BODY_READ_TIMEOUT = 30  # 本文全体を読み終えるまでの秒数
UPLOAD_READ_TIMEOUT = 120
HEADER_READ_TIMEOUT = 30   # 要求の1行目とヘッダーを受け取り終えるまでの秒数（接続して黙ったままの相手にスレッドを持たせ続けない）
CHAT_IMG_TYPES = {"image/png", "image/jpeg", "image/gif", "image/webp"}
PACK_FRAME = re.compile(r"^/pack-frame/([a-z0-9][a-z0-9-]{0,40})/(.+)$")
PACK_ASSET_TTL = 3600
SKIN_CSS = re.compile(r"^/skin/[a-z0-9-]{1,40}\.css$")   # 設定の「見た目」で選んだ着せ替え（serve の skin_css。入っている標準パックだけ返す）
# 資料を読むだけの API（スマホの画面の doc.js）。?path= だけ通す（読める場所の検査は serve の doc_safe_path）
DOC_GET = {"/api/md", "/api/raw", "/api/pdf", "/api/chat-video"}
ALLOW_GET = DOC_GET | {"/m.html", "/mobile.css", "/ui-parts.css", "/look.css", "/js/mobile/look.js", "/pack-ui.js", "/js/core/i18n.js", "/js/core/icons.js", "/js/core/chat-media.js", "/js/core/chat-title-suggestion.js",
                       "/js/locales/en.js", "/js/locales/en-chat-tools.js", "/js/locales/en-packs.js", "/js/locales/en-screens.js", "/js/locales/translations.js", "/js/locales/core-messages.js",
                       "/mobile-nav.css", "/pack-sdk.js", "/pack-ui.css", "/pack-blocks.css", "/pack-blocks.js", "/js/core/pack-frame.js",
                       "/js/core/ai-request-id.js", "/js/core/chat-options.js", "/js/core/chat-choice.js", "/js/core/chat-recap-turns.js", "/js/core/chat-progress.js", "/js/locales/chat-recap.js", "/js/locales/chat-speech.js", "/js/mobile/chat-recap.js", "/js/core/ask-actions.js",
                       "/chat-markdown.css", "/chat-offers.css", "/chat-progress.css", "/js/core/chat-offers.js", "/js/locales/chat-offers.js", "/js/core/chat-markdown.js", "/js/core/chat-stream.js", "/js/core/md-footnotes.js", "/js/core/chat-browser.js", "/js/locales/extension-review.js", "/math.css", "/js/core/math.js", "/vendor/katex/katex.min.js", "/vendor/katex/katex.min.css", "/js/core/command-words.js",
                       "/secret-ask.css", "/js/core/secret-patterns.js", "/js/core/secret-scan.js", "/js/locales/secret-scan.js", "/js/locales/chat-secret.js",
                       "/js/core/claude-payg-ask.js", "/js/locales/claude-billing.js",
                       "/chat-image-editor.css", "/js/core/chat-image-editor.js",
                       "/code-highlight.css", "/js/core/code-highlight.js", "/js/core/md-anchors.js", "/js/core/md-cjk.js", "/js/core/md-mark.js", "/js/features/chat-toc.js",
                       "/vendor/highlight.min.js", "/vendor/highlight-powershell.min.js", "/vendor/highlight-dockerfile.min.js",   # chat replies: code colors, headings, marks, contents list
                       "/js/mobile/mobile.js", "/js/mobile/chat.js", "/js/mobile/chat-attach.js", "/js/mobile/chat-approve.js",
                       "/js/mobile/approval-notice.js",
                       "/js/mobile/day.js", "/js/mobile/task.js", "/js/mobile/memo.js", "/js/mobile/doc.js", "/js/mobile/cache.js", "/js/mobile/nav.js", "/js/mobile/pack.js", "/js/mobile/settings.js",
                       "/js/mobile/chat-media.js", "/js/mobile/update.js", "/js/mobile/share-inbox.js", "/vendor/marked.umd.js", "/vendor/purify.min.js",
                       "/md-table.css", "/js/features/md-table.js", "/md-blocks.css", "/js/features/md-blocks.js", "/memo-refs.css", "/memo-history.css", "/js/features/memo-host.js", "/js/features/memo-refs.js", "/js/features/memo-history.js", "/vendor/toastui-editor-all.min.js", "/vendor/toastui-editor.min.css",   # メモの見たままのエディタと表
                       "/js/locales/diagram.js", "/js/features/diagram-icons.js", "/js/features/diagram-layouts.js", "/js/features/diagram.js",
                       "/chat-widgets.css", "/js/features/chat-widgets.js", "/js/features/chat-inline.js", "/js/mobile/inline.js",   # 生成 UI・注記・タスクの札
                       "/motion.css", "/js/core/motion.js", "/loading.css", "/js/core/loading.js", "/js/core/select-menu.js", "/js/core/field-menu.js", "/js/core/date-menu.js", "/js/core/time-menu.js", "/js/core/tooltip.js", "/startup.css",   # shared motion (accordion, chat entrance)
                       "/ai-orb.css", "/js/core/ai-orb.js", "/js/core/orb-chat.js",
                       "/js/core/orb-actions.js", "/js/locales/orb-actions.js", "/approval-card.css", "/js/locales/approval-facts.js",   # AI orb on approval cards
                       "/vendor/mermaid.min.js", "/data.js", "/api/data", "/api/memos", "/api/memo", "/api/chat", "/api/docs", "/api/docs/search", "/api/health",
                       "/api/ai-sessions/count",   # AI管制塔の判断待ちの件数だけ（本文は返さない）
                       "/js/mobile/chat-cards.js", "/js/locales/mobile-cards.js", "/js/features/chat-delegate-card.js", "/js/features/chat-review.js",   # cards in chat replies
                       "/js/features/chat-schedule.js", "/js/features/chat-map.js", "/chat-map.css", "/vendor/leaflet.js", "/vendor/leaflet.css",
                       "/js/mobile/waiting.js", "/js/locales/mobile-waiting.js", "/api/chat-waiting",   # approvals and unread replies: titles only
                       "/js/mobile/overdue.js", "/api/overdue",   # 期限超過の振り分け（案を読むだけ。反映は _post_ok の /api/task triage）
                       "/js/mobile/quick-review.js", "/quick-review.css", "/api/review-quick"}   # one-minute review: read the planned tasks (written by _post_ok /api/daily quick_review)
ALLOW_GET |= {f"/vendor/katex/fonts/{p.name}" for p in (Path(__file__).resolve().parent.parent / "app/vendor/katex/fonts").glob("*.woff2")}
STATIC = {p for p in ALLOW_GET if not p.startswith("/api/") and p != "/data.js"}   # ETag で覚えさせる画面の部品
# PC の画面も許可した端末でも通さないもの（外から触ると危ない・外では意味がない）
# 鍵なしで返す画面の部品（ホーム画面に置いたときの manifest と、通知を受け取る service worker。中身は誰に見えてもよいもの）
PUBLIC_GET = {"/sw.js", "/manifest.webmanifest", "/brand/bridge-192.png", "/brand/bridge-180.png"}
FULL_DENY = {"/api/notify-history", "/api/remote", "/api/account", "/api/secrets", "/api/passwords", "/api/launch", "/api/codex/test", "/api/terminal", "/api/web", "/api/web-library", "/api/browser-icon", "/api/browser-weather", "/api/ics"}   # ターミナル（PC を丸ごと操作できる）と Web の取り寄せ（PC の内側のネットワークに触れうる）は外から使わせない
FULL_DENY_POST = {"/api/chat-visuals", "/api/browser-research", "/api/launcher", "/api/pc", "/api/open-file", "/api/deps", "/api/apps", "/api/harness"}
_LOCK = threading.Lock()


def _workspace() -> Path:
    for c in (os.environ.get("BRIDGE_HOME"), Path.cwd()):
        if c and (Path(c) / "data").is_dir():
            return Path(c)
    f = Path.home() / ".config" / "bridge" / "home"
    return Path(f.read_text(encoding="utf-8").strip()) if f.exists() else Path.cwd()


def _dir(ws: Path) -> Path:
    d = ws / ".bridge" / "remote"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _h(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


def _load(f: Path, default):
    try:
        return json.loads(f.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def _save(f: Path, v) -> None:
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(v, ensure_ascii=False, indent=1), encoding="utf-8")
    os.chmod(tmp, 0o600)
    tmp.replace(f)


# ================= 端末とコード =================
def new_code(ws: Path, *, device_id: str = "") -> str:
    code = "".join(secrets.choice("0123456789") for _ in range(8))   # スマホの数字キーで打てるよう数字だけ（10分・5回までなので総当たりは無理）
    with _LOCK:
        pending = {"hash": _h(code), "expires": time.time() + PAIR_TTL, "tries": 0}
        if device_id:
            pending["device_id"] = device_id
        _save(_dir(ws) / "pair.json", pending)
    return code


def norm_code(code: str) -> str:
    """スマホで打ったコードから数字だけを取り出す（全角の数字・区切りの - や空白・ー などは無視）。"""
    import unicodedata
    return "".join(ch for ch in unicodedata.normalize("NFKC", code or "") if ch.isdigit())


def pair(ws: Path, code: str, name: str) -> str:
    """コードが合えば端末を登録して鍵を返す。違えば ValueError。"""
    f, rf = _dir(ws) / "pair.json", _dir(ws) / REVIEW_FILE
    with _LOCK:
        h = _h(norm_code(code))
        p = _load(f, None)
        live = bool(p) and time.time() <= p.get("expires", 0)
        r = _load(rf, None)
        device_id = None
        if r and hmac.compare_digest(r.get("hash", ""), h):
            pass   # the review code stays valid for the next reviewer's phone
        elif live and hmac.compare_digest(p["hash"], h):
            device_id = p.get("device_id")
            f.unlink(missing_ok=True)
        else:
            if r:   # wrong guesses also wear out the review code
                r["tries"] = r.get("tries", 0) + 1
                rf.unlink(missing_ok=True) if r["tries"] >= REVIEW_TRIES else _save(rf, r)
            if not live:
                if r:
                    raise ValueError("コードが違います")
                raise ValueError("コードが無いか、期限が切れています。PC で出し直してください")
            p["tries"] = p.get("tries", 0) + 1
            if p["tries"] >= PAIR_TRIES:
                f.unlink(missing_ok=True)
                raise ValueError("コードを何度も間違えたので、無効にしました。PC で出し直してください")
            _save(f, p)
            raise ValueError("コードが違います")
        token = _add_device_locked(ws, name, device_id)
        import remote_approve   # registered by code: the approval window opened with it is no longer needed
        remote_approve.close_locked(ws, device_id or "")
    return token


def _add_device_locked(ws: Path, name: str, device_id: str | None = None, how: str = "code") -> str:
    """Register a device and return its key (the caller holds _LOCK). how: "code" or "approval"."""
    token = secrets.token_urlsafe(32)
    devs = _load(_dir(ws) / "devices.json", [])
    devs.append({"id": device_id or secrets.token_hex(4), "name": (name or "スマホ").strip()[:40], "hash": _h(token),
                 "created": dt.datetime.now().isoformat(timespec="seconds"), "last_seen": None, "how": how})
    _save(_dir(ws) / "devices.json", devs)
    return token


def review_code(ws: Path, on: bool = True) -> str | None:
    """A reusable code for app review: any number of phones can register with it until it is turned off.
    Only for a demo workspace with sample data (docs/commands.md). Wrong guesses still wear it out."""
    rf = _dir(ws) / REVIEW_FILE
    with _LOCK:
        if not on:
            rf.unlink(missing_ok=True)
            return None
        code = "".join(secrets.choice("0123456789") for _ in range(8))
        _save(rf, {"hash": _h(code), "tries": 0, "created": dt.datetime.now().isoformat(timespec="seconds")})
    return code


def device_of(ws: Path, token: str | None) -> dict | None:
    if not token:
        return None
    h = _h(token)
    for d in _load(_dir(ws) / "devices.json", []):
        if hmac.compare_digest(d.get("hash", ""), h):
            return d
    return None


def computer_os() -> str:
    """Which kind of computer this is, for the phone's chat header. WSL counts as Windows: that is the PC the user sees."""
    import wsl_env
    if sys.platform == "darwin":
        return "Mac"
    return "Windows" if sys.platform == "win32" or wsl_env.is_wsl() else "Linux"


def mobile_connection(device: dict | None = None, *, ws: Path | None = None) -> dict:
    """スマホの設定に出す接続情報と Cloud の入口。"""
    import account
    from cloud_link import DEFAULT_URL, browser_url
    from release import version
    try:
        cloud_url = browser_url(account.cloud_url(ws)) if ws is not None else DEFAULT_URL
        if "@" in urlparse(cloud_url).netloc:
            cloud_url = None
    except ValueError:
        cloud_url = None
    return {"computer": socket.gethostname(), "os": computer_os(), "registered": device is not None,
            "device": device.get("name", "") if device else "", "version": version(), "cloud_url": cloud_url,
            "trial_open": bool(ws is not None and cloud_url and account.trial_open(ws)),
            # DayShirube Cloud stopped taking this PC's key: the phone can still be told here (same network) to reconnect on the PC.
            "cloud_key_rejected": bool(ws is not None and _BG["cloud"] and _BG["cloud"].key_rejected)}


def touch(ws: Path, dev_id: str) -> None:
    """最後に使った時刻（1分に1回だけ書く）。"""
    with _LOCK:
        f = _dir(ws) / "devices.json"
        devs = _load(f, [])
        now = dt.datetime.now()
        for d in devs:
            if d["id"] == dev_id:
                if d.get("last_seen") and now - dt.datetime.fromisoformat(d["last_seen"]) < dt.timedelta(minutes=1):
                    return
                d["last_seen"] = now.isoformat(timespec="seconds")
        _save(f, devs)


def set_full(ws: Path, dev_id: str, on: bool) -> bool:
    """端末に PC の画面も許可する・やめる（PC の設定の画面からだけ）。"""
    with _LOCK:
        f = _dir(ws) / "devices.json"
        devs = _load(f, [])
        hit = [d for d in devs if d["id"] == dev_id]
        for d in hit:
            d["full"] = bool(on)
        _save(f, devs)
    return bool(hit)


def full_ok(method: str, path: str) -> bool:
    """PC の画面も許可した端末に通してよいか。"""
    if path in FULL_DENY or path.startswith("/api/secrets"):
        return False
    return not (method == "POST" and path in FULL_DENY_POST)


def _mobile_ua(ua: str) -> bool:
    return any(k in (ua or "") for k in ("iPhone", "Android", "Mobile", "iPod"))


def revoke(ws: Path, dev_id: str) -> int:
    with _LOCK:
        f = _dir(ws) / "devices.json"
        devs = _load(f, [])
        keep = [] if dev_id == "all" else [d for d in devs if d["id"] != dev_id]
        _save(f, keep)
    import webpush
    webpush.drop_devices(ws, {d["id"] for d in keep})   # 外した端末には通知も送らない
    return len(devs) - len(keep)


# ================= 通してよい依頼 =================
def _iso_day(value) -> bool:
    try:
        return isinstance(value, str) and len(value) == 10 and dt.date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False


def _post_ok(path: str, body: dict) -> dict | None:
    """スマホの画面が使う書き込みだけ通す。通すときは（必要なら直した）本文、通さないなら None。"""
    if path == "/api/mobile-pack-store":
        action = body.get("action")
        fields = {"id", "action", "group"}
        if action in ("get", "set"):
            fields.add("key")
        if action == "set":
            fields.update(("value", "expected"))
        if action in ("get", "set", "list") and set(body) <= fields and isinstance(body.get("id"), str):
            return body
        return None
    if path == "/api/status":
        if set(body) <= {"id", "status"} and body.get("status") in ("done", "doing", "todo") and isinstance(body.get("id"), str):
            return body
        if set(body) <= {"id", "status", "waiting_for"} and body.get("status") == "waiting" and isinstance(body.get("id"), str) \
                and isinstance(body.get("waiting_for"), str) and body["waiting_for"].strip():
            return {"id": body["id"], "status": "waiting", "waiting_for": body["waiting_for"][:300]}
        if set(body) <= {"undo", "fallback"} and isinstance(body.get("undo"), str):
            return body
        return None
    if path == "/api/ai-sessions/review":   # スマホで読んだ会話を判断待ちから外すだけ。返すのは件数だけ（本文は出さない）
        sid = body.get("session")
        if set(body) <= {"action", "session", "brief"} and body.get("action") == "read" and isinstance(sid, str) and re.fullmatch(r"[0-9a-f-]{36}", sid):
            return {"action": "read", "session": sid, "brief": True}
        return None
    if path == "/api/chat-waiting":   # mark replies as read
        xs = body.get("sessions")
        if set(body) == {"action", "sessions"} and body["action"] == "read" and isinstance(xs, list) and len(xs) <= 30 \
                and all(isinstance(x, str) and 0 < len(x) <= 200 for x in xs):
            return body
        return None
    if path == "/api/reload-now":   # 画面の上の「今すぐ切り替える」（新しい本体のコードで serve を起動し直すだけ。js/mobile/update.js）
        return {}
    if path == "/api/daily":   # one-minute review only (done / carry per planned task; tools/quick_review.py checks the items)
        import quick_review
        if body.get("action") != "quick_review" or set(body) - {"action", "date", "items", "note"}:
            return None
        if body.get("date") is not None and not (isinstance(body["date"], str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", body["date"])):
            return None
        try:
            items, note = quick_review.validate(body.get("items"), body.get("note") or "")
        except (ValueError, TypeError):
            return None
        return {"action": "quick_review", "date": body.get("date"), "items": items, "note": note}
    if path == "/api/task":   # 大枠とタイトルだけの追加、次の一手・待っているものの書き換え
        import request_ids
        rid = body.get("request_id")   # optional resend-safe ID (tools/request_ids.py)
        if rid is not None and not request_ids.valid(rid):
            return None
        rid_out = {"request_id": rid} if rid is not None else {}
        if body.get("action") in ("assignee", "status"):
            if set(body) - {"request_id"} != {"action", "id", "title", "from", "to"} or not all(
                    isinstance(body[k], str) and (body[k].strip() or k == "from") for k in ("id", "title", "from", "to")):
                return None
            if body["action"] == "status":
                return body if body["to"] in ("doing", "done", "dropped") else None
            return body if len(body["to"]) <= 100 else None
        meeting = {}
        if "meeting" in body:
            m = body["meeting"]
            if not (isinstance(m, dict) and set(m) == {"date", "name", "note"} and _iso_day(m["date"])
                    and all(isinstance(m[k], str) and m[k].strip() and len(m[k]) <= limit
                            for k, limit in (("name", 120), ("note", 1000))) and "｜" not in m["name"]):
                return None
            if body.get("action") == "meeting":
                if set(body) - {"request_id"} == {"action", "id", "title", "meeting"} and all(
                        isinstance(body[k], str) and body[k].strip() for k in ("id", "title")):
                    return body
                return None
            if body.get("action") != "add" or "check_duplicate" not in body:
                return None
            meeting = {"meeting": m}
        if body.get("action") == "add":
            if "assignee" in body:
                name = body["assignee"]
                if not isinstance(name, str) or not name.strip() or len(name) > 100 or "check_duplicate" not in body:
                    return None
                meeting["assignee"] = name
            project, title = body.get("project"), body.get("title")
            if set(body) - {"request_id", "meeting", "assignee"} == {"action", "project", "title", "due", "check_duplicate"}:   # picked from a chat reply (js/mobile/chat-cards.js)
                due = body["due"]
                if body["check_duplicate"] is True and (due is None or _iso_day(due)) and isinstance(project, str) and project.strip() \
                        and isinstance(title, str) and 0 < len(title.strip()) <= 200:
                    return {"action": "add", "project": project, "title": title.strip(), "due": due, "check_duplicate": True, **meeting, **rid_out}
                return None
            if set(body) - {"request_id"} == {"action", "project", "title"} and isinstance(project, str) and project.strip() \
                    and isinstance(title, str) and 0 < len(title.strip()) <= 200:
                return {"action": "add", "project": project, "title": title.strip(), **rid_out}
            return None
        if body.get("action") == "triage":   # overdue triage: new dates / no date / done / dropped / nudge only (tools/overdue.py)
            import overdue
            if set(body) - {"request_id"} != {"action", "items"}:
                return None
            try:
                items = overdue.validate(body.get("items"))
            except (ValueError, TypeError):
                return None
            if any(not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,40}", x["id"]) for x in items):
                return None
            return {"action": "triage", "items": items, **rid_out}
        f = body.get("fields")
        if body.get("action") == "update" and isinstance(f, dict) and set(f) == {"due"}:   # only with the date it was changed from
            old = body.get("expected_due")
            if set(body) - {"request_id"} == {"action", "id", "fields", "expected_due"} and isinstance(body["id"], str) \
                    and _iso_day(f["due"]) and (old is None or _iso_day(old)):
                return {"action": "update", "id": body["id"], "fields": {"due": f["due"]}, "expected_due": old, **rid_out}
            return None
        if body.get("action") == "update" and isinstance(body.get("id"), str) and isinstance(f, dict) and f \
                and set(f) <= {"next_action", "waiting_for"} and all(isinstance(v, str) for v in f.values()):
            return {"action": "update", "id": body["id"], "fields": {k: v[:300] for k, v in f.items()}, **rid_out}
        return None
    if path == "/api/memo":   # 新しいメモの保存と、コメントの追加・返信・解決だけ（既存のメモの上書き・削除・取り込み・コメントの削除はしない）。書いた時間帯は serve が確かめる
        if body.get("action") == "comment" and isinstance(body.get("id"), str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}_\d{4}(-\d+)?", body["id"]):
            op, by = body.get("op"), body.get("by")
            out = {"action": "comment", "id": body["id"], "op": op, **({"by": by[:40]} if isinstance(by, str) else {})}
            if op == "add" and isinstance(body.get("text"), str) and isinstance(body.get("quote", ""), str):
                return {**out, "text": body["text"][:4000], "quote": body.get("quote", "")[:300]}
            if op == "reply" and isinstance(body.get("cid"), str) and isinstance(body.get("text"), str):
                return {**out, "cid": body["cid"][:20], "text": body["text"][:4000]}
            if op == "resolve" and isinstance(body.get("cid"), str) and isinstance(body.get("resolved", True), bool):
                return {**out, "cid": body["cid"][:20], "resolved": body.get("resolved", True)}
            return None
        if body.get("action") == "save" and not body.get("id") and isinstance(body.get("text"), str):
            import request_ids
            out = {"action": "save", "title": str(body.get("title") or "")[:200], "text": body["text"]}
            if body.get("request_id") is not None:   # resend-safe new memo (tools/request_ids.py)
                if not request_ids.valid(body["request_id"]):
                    return None
                out["request_id"] = body["request_id"]
            if isinstance(body.get("context"), dict):
                out["context"] = body["context"]
            return out
        return None
    if path == "/api/chat":
        if body.get("action") == "stop" and isinstance(body.get("job"), str):
            return {"action": "stop", "job": body["job"]}
        if body.get("action") == "approve" and isinstance(body.get("job"), str) and isinstance(body.get("id"), str) \
                and isinstance(body.get("allow"), bool):   # 承認カードの［許可］［拒否］
            return {"action": "approve", "job": body["job"], "id": body["id"], "allow": body["allow"]}
        if body.get("action") == "delegate":   # the person pressed the card: one new chat, in the same folder as this one
            xs = body.get("targets")
            t = xs[0] if isinstance(xs, list) and len(xs) == 1 and isinstance(xs[0], dict) else {}
            if set(body) == {"action", "session", "request", "targets", "auto_resume"} and set(t) == {"kind", "id", "message"} \
                    and t["kind"] == "new-chat" and isinstance(t["id"], str) and re.fullmatch(r"[A-Za-z0-9._-]{1,64}", t["id"]) \
                    and isinstance(t["message"], str) and 0 < len(t["message"].strip()) <= 4000 and isinstance(body["session"], str) \
                    and isinstance(body["request"], str) and re.fullmatch(r"[0-9a-f]{32}", body["request"]):
                return {"action": "delegate", "session": body["session"], "request": body["request"],
                        "targets": [{k: t[k] for k in ("kind", "id", "message")}], "auto_resume": True}
            return None
        if body.get("action") == "claude-payg-ok":   # pay as you go was chosen in the check before sending
            return {"action": "claude-payg-ok"}
        if body.get("action") == "allow-secrets" and isinstance(body.get("text"), str):   # send as is (secret-scan.js)
            return {"action": "allow-secrets", "text": body["text"][:200_000]}
        if body.get("action") == "suggest-title" and isinstance(body.get("session"), str):
            return {"action": "suggest-title", "session": body["session"]}
        if body.get("action") == "recap":   # summary of the open chat (chat_suggest.recap): text only, runs without tools
            turns = body.get("turns")
            if not (isinstance(turns, list) and 1 <= len(turns) <= 8 and all(
                    isinstance(t, dict) and isinstance(t.get("user"), str) and isinstance(t.get("reply"), str) for t in turns)
                    and isinstance(body.get("agent"), str) and isinstance(body.get("language"), str)):
                return None
            return {"action": "recap", "turns": [{"user": t["user"][:1000], "reply": t["reply"][:2600]} for t in turns],
                    "agent": body["agent"][:64], "language": body["language"][:20]}
        if body.get("action") == "rename" and isinstance(body.get("session"), str) and isinstance(body.get("title"), str):
            return {"action": "rename", "session": body["session"], "title": body["title"][:60]}
        if body.get("action") or not isinstance(body.get("message"), str):
            return None
        keep = {k: body[k] for k in ("message", "session", "agent", "title") if body.get(k) is not None}
        if "request_id" in body:
            value = body["request_id"]
            if not isinstance(value, str) or not re.fullmatch(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}", value):
                return None
            keep["request_id"] = value
        if body.get("effort") in ("low", "medium", "high", "xhigh", "max"):   # 考える深さ（画面の「深さ」）
            keep["effort"] = body["effort"]
        if body.get("service_tier") in ("default", "fast"):
            keep["service_tier"] = body["service_tier"]
        if isinstance(body.get("model"), str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,63}", body["model"]):   # モデル（画面の一覧の名前。- で始まるものは通さない）
            keep["model"] = body["model"]
        imgs = body.get("images")
        if imgs is not None:   # 添付の画像（形と枚数だけ確かめる。中身は serve が確かめる）
            if not (isinstance(imgs, list) and len(imgs) <= 5 and all(isinstance(x, dict) and x.get("media_type") in CHAT_IMG_TYPES
                                                                     and isinstance(x.get("data"), str) for x in imgs)):
                return None
            keep["images"] = [{"media_type": x["media_type"], "data": x["data"]} for x in imgs]
        return {**keep, "mode": "safe"}   # 外からは「おまかせ」にしない
    return None


def device_cookie(token: str, secure: bool | str) -> str:
    """端末の鍵のクッキー。Lax: ほかのアプリやサイトのリンクから開いても送られる（Strict だと送られず、登録の画面に回っていた）。
    書き込みは独自ヘッダ（X-Focus）がないと通さないので、Lax でも他サイトからの書き込みはできない。"""
    sec = "; Secure" if secure is True or secure == "; Secure" else ""
    return f"{COOKIE}={token}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax{sec}"


# Setup pages share the phone app's look (setup_look.py). {head} is filled in by pair_page / paired_page.
PAIR_HTML = """{head}<h1>{title}</h1>
<p>{instructions}</p>{message}
<form method="post" action="pair"><label>{code_label}<input id="code" name="code" value="{code}" inputmode="numeric" autocomplete="one-time-code" autocorrect="off" autocapitalize="off" spellcheck="false" maxlength="16" required autofocus></label>
<label>{device_name}<input name="name" maxlength="40" placeholder="{example}"></label><button>{register}</button></form>{skip}</main></body></html>"""

PAIR_TEXT = {
    "ja": {
        "title": "スマホを登録",
        "instructions": "PC の DayShirube で［設定 → スマホ → 端末を追加］を開き、表示されたコードを入力してください。",
        "code_label": "コード（8桁）",
        "device_name": "この端末の名前",
        "example": "例: iPhone",
        "register": "登録",
    },
    "en": {
        "title": "Register your phone",
        "instructions": "On your computer, go to Settings → Mobile → Add device in DayShirube and enter the code shown.",
        "code_label": "8-digit code",
        "device_name": "Device name",
        "example": "Example: iPhone",
        "register": "Register",
    },
}
# Shown once right after a phone is registered, then moves on to the phone screen (m.html) by itself.
# No script: a meta refresh moves on, so it also works where scripts are restricted.
PAIRED_HTML = """{head}{done}<h1>{title}</h1><p>{detail}</p><a class="btn" href="m.html#paired">{open}</a></main></body></html>"""
PAIRED_TEXT = {
    "ja": {"title": "登録できました", "detail": "このスマホから DayShirube を開けます", "open": "開く"},
    "en": {"title": "You're all set", "detail": "This phone can now open DayShirube", "open": "Open"},
}

PAIR_ERRORS_EN = {
    "コードが無いか、期限が切れています。PC で出し直してください": "The code is missing or expired. Generate a new one on your computer.",
    "コードを何度も間違えたので、無効にしました。PC で出し直してください": "Too many incorrect attempts. Generate a new code on your computer.",
    "コードが違います": "Incorrect code.",
}


def _pair_language(ws: Path) -> str:
    import yaml

    try:
        data = yaml.safe_load((ws / "data" / "ui.yaml").read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError):
        data = {}
    return "en" if isinstance(data, dict) and data.get("language") == "en" else "ja"


def paired_page(ws: Path) -> str:
    import re

    language = _pair_language(ws)
    import setup_look

    text = PAIRED_TEXT[language]
    substitutions = {**text, "lang": language, "done": setup_look.DONE,
                     "head": setup_look.head(language, text["title"], '<meta http-equiv="refresh" content="2;url=m.html#paired">')}
    return re.sub(r"\{([a-z_]+)\}", lambda match: substitutions[match[1]], PAIRED_HTML)


def pair_page(ws: Path, message: str = "", prefill: str = "", skip: str = "") -> str:
    """skip: ready HTML shown under the form (how to register without a code)."""
    from html import escape
    import re

    import setup_look

    language = _pair_language(ws)
    if language == "en":
        message = PAIR_ERRORS_EN.get(message, message)
    substitutions = {
        **PAIR_TEXT[language], "lang": language, "code": norm_code(prefill),
        "head": setup_look.head(language, PAIR_TEXT[language]["title"]) + setup_look.HERO,
        "message": f'<p class="err">{escape(message)}</p>' if message else "",
        "skip": skip,
    }
    if substitutions["code"]:
        substitutions["instructions"] = ("Check the code on your PC, then tap Register." if language == "en"
                                         else "PC に表示された番号と同じことを確認し、［登録］を押してください。")
    return re.sub(r"\{([a-z_]+)\}", lambda match: substitutions[match[1]], PAIR_HTML)


def make_handler(ws: Path, serve_port: int):
    import packs

    # 隔離枠の中では SameSite=Lax の端末 Cookie が送られない。枠の読み込み時だけ
    # 1パックと共通部品の GET に使える期限付きの URL を渡す。
    pack_tickets: dict[str, tuple[str, str, float]] = {}

    def issue_pack_ticket(device: dict, pack: str) -> str:
        now = time.monotonic()
        with _LOCK:
            for ticket, (device_hash, pack_id, deadline) in list(pack_tickets.items()):
                if deadline <= now:
                    del pack_tickets[ticket]
                elif (device_hash, pack_id) == (device["hash"], pack) and deadline - now > PACK_ASSET_TTL / 2:
                    return ticket
            ticket = secrets.token_urlsafe(24)
            pack_tickets[ticket] = (device["hash"], pack, now + PACK_ASSET_TTL)
            return ticket

    class H(BaseHTTPRequestHandler):
        server_version = "BridgeRemote"

        def handle_one_request(self):
            # ヘッダーを待つあいだだけ期限を付ける（キープアライブの次の要求も同じ）。返事の書き出しには付けない（遅い回線の動画など）
            self.connection.settimeout(HEADER_READ_TIMEOUT)
            super().handle_one_request()

        def parse_request(self):
            ok = super().parse_request()
            self.connection.settimeout(None)
            return ok

        def log_message(self, fmt, *a):   # 本文・クッキーは出さない
            path = urlparse(getattr(self, "path", "") or "").path   # ヘッダーの前に期限が切れたときは path が無い
            if path.startswith("/mobile-pack/"):
                path = "/mobile-pack/…"
            sys.stderr.write(f"[remote] {getattr(self, 'command', None) or '-'} {path} {a[1] if len(a) > 1 else ''}\n")

        def _send_headers(self, code: int, size: int, ctype: str, extra: dict | None = None) -> None:
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(size))
            self.send_header("Cache-Control", (extra or {}).pop("Cache-Control", "no-store"))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            policy = (extra or {}).get("Content-Security-Policy", "")
            frame = "sandbox allow-scripts" in policy and urlparse(self.path).path.startswith("/mobile-pack/")
            self.send_header("X-Frame-Options", "SAMEORIGIN" if frame or getattr(self, "_full", False) else "DENY")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()

        def _send(self, code: int, body: bytes, ctype: str, extra: dict | None = None) -> None:
            self._send_headers(code, len(body), ctype, extra)
            self.wfile.write(body)

        def _json(self, code: int, v: dict) -> None:
            self._send(code, json.dumps(v, ensure_ascii=False).encode(), "application/json; charset=utf-8")

        def _pair_page(self, msg: str = "", code: int = 200, prefill: str = "") -> None:
            skip = ""
            if self._relayed() and not prefill:   # through Cloud: the PC can allow this phone without a code
                import remote_approve
                skip = remote_approve.skip_code(_pair_language(ws))
            self._send(code, pair_page(ws, msg, prefill, skip).encode(), "text/html; charset=utf-8")

        # ---- Registration by approval on the PC (tools/remote_approve.py) ----
        def _relayed(self) -> bool:
            import relay_link
            return hmac.compare_digest(self.headers.get(relay_link.RELAY_HEADER) or "", relay_link.RELAY_MARK)

        def _approvable(self) -> bool:
            import remote_approve
            return self._relayed() and remote_approve.is_open(ws)

        def _approve_page(self, message: str = "", code: int = 200) -> None:
            import remote_approve
            lang = _pair_language(ws)
            name = remote_approve.device_name(self.headers.get("User-Agent") or "")
            self._send(code, remote_approve.request_page(lang, name, message).encode(), "text/html; charset=utf-8")

        def _req_cookie(self, value: str, max_age: int) -> str:
            import remote_approve
            secure = "; Secure" if self.headers.get("X-Forwarded-Proto") == "https" else ""
            return f"{remote_approve.REQ_COOKIE}={value}; Path=/pair; Max-Age={max_age}; HttpOnly; SameSite=Lax{secure}"

        def _approve_request(self, raw: bytes) -> None:
            import remote_approve
            lang = _pair_language(ws)
            if not self._approvable():
                return self._pair_page()
            f = {k: v[0] for k, v in parse_qs(raw.decode("utf-8", "replace")).items()}
            try:
                secret, _ = remote_approve.request(ws, f.get("name", ""))
            except ValueError as ex:
                if str(ex) == "busy":
                    return self._approve_page(remote_approve.TEXT[lang]["busy"], 429)
                return self._pair_page()
            self._send(303, b"", "text/plain", {"Location": "wait", "Set-Cookie": self._req_cookie(secret, remote_approve.WINDOW_TTL)})

        def _approve_wait(self) -> None:
            import remote_approve
            from http.cookies import SimpleCookie
            lang = _pair_language(ws)
            jar = SimpleCookie()
            try:
                jar.load(self.headers.get("Cookie") or "")
            except Exception:
                pass
            secret = jar[remote_approve.REQ_COOKIE].value if remote_approve.REQ_COOKIE in jar else ""
            # Only through the relay: the same check as asking (a key is never handed out another way).
            state, number, token = remote_approve.collect(ws, secret) if self._relayed() else ("gone", None, None)
            if state == "pending":
                return self._send(200, remote_approve.wait_page(lang, number).encode(), "text/html; charset=utf-8")
            clear = self._req_cookie("", 0)
            if state == "approved":
                # One Set-Cookie only: the relay passes headers as a map, so a second one would replace the key.
                # The request cookie is useless now (the request is gone) and expires by itself.
                secure = self.headers.get("X-Forwarded-Proto") == "https"
                return self._send(303, b"", "text/plain", {"Location": "../pair?done=1", "Set-Cookie": device_cookie(token, secure)})
            self._send(200, remote_approve.end_page(lang, state if state == "denied" else "gone").encode(),
                       "text/html; charset=utf-8", {"Set-Cookie": clear})

        def _device(self) -> dict | None:
            from http.cookies import SimpleCookie
            c = SimpleCookie()
            try:
                c.load(self.headers.get("Cookie") or "")
            except Exception:
                return None
            d = device_of(ws, c[COOKIE].value if COOKIE in c else None)
            if d:
                touch(ws, d["id"])
                self._token = c[COOKIE].value
                self._full = bool(d.get("full"))
            return d

        def _forward(self, method: str, path: str, body: bytes | None = None, extra: dict | None = None,
                     focus: bool = True, ctype: str | None = None, phone_import=False) -> None:
            # 入口を通ったことと、PC の画面も許可された端末かを serve に伝える
            h = {"Host": f"localhost:{serve_port}", "X-Bridge-Remote": "1" if getattr(self, "_full", False) else "limited"}
            if focus:
                h["X-Focus"] = "1"
            if "Sec-Fetch-Site" in self.headers:
                h["Sec-Fetch-Site"] = self.headers["Sec-Fetch-Site"]
            if body:
                h["Content-Type"] = ctype or "application/json"
            source = urlparse(path).path
            video = method == "GET" and (source == "/api/chat-video" or (
                source.startswith("/pack-frame/") and source.lower().endswith((".webm", ".mp4"))
            ))
            if video and self.headers.get("Range"):
                h["Range"] = self.headers["Range"]
            req = urllib.request.Request(f"http://127.0.0.1:{serve_port}{path}", data=body, method=method, headers=h)
            def keep(hd):   # ダウンロードの名前などは渡す
                keys = ("Content-Disposition", "Cross-Origin-Resource-Policy", "Content-Security-Policy")
                if video:
                    keys += ("Content-Range", "Accept-Ranges")
                return {k: hd[k] for k in keys if hd.get(k)}
            try:
                with urllib.request.urlopen(req, timeout=120) as r:
                    if video:
                        self._send_headers(r.status, int(r.headers["Content-Length"]), r.headers["Content-Type"], keep(r.headers))
                        try:
                            shutil.copyfileobj(r, self.wfile, 1024 * 1024)
                        except (OSError, http.client.IncompleteRead):
                            self.close_connection = True
                        return
                    body, ctype, more = r.read(), r.headers.get("Content-Type") or "application/octet-stream", {**keep(r.headers), **(extra or {})}
                    if phone_import:
                        from phone_import import receipt
                        try:
                            return self._json(200, receipt(path, body))
                        except (ValueError, KeyError, TypeError, AttributeError):
                            return self._json(502, {"error": "invalid_receipt"})
                    if method == "GET" and r.status == 200 and path.split("?")[0] in STATIC and "Set-Cookie" not in more:
                        # 画面の部品（JS・CSS）: 中身の指紋（ETag）で、変わっていなければ中身を送らない（中継を通る量を減らす）
                        tag = '"' + hashlib.sha256(body).hexdigest()[:20] + '"'
                        more.update({"ETag": tag, "Cache-Control": "no-cache"})
                        if tag in [t.strip() for t in (self.headers.get("If-None-Match") or "").split(",")]:
                            return self._send(304, b"", ctype, more)
                    self._send(r.status, body, ctype, more)
            except urllib.error.HTTPError as e:
                with e:
                    if phone_import:
                        return self._json(e.code, {"error": "import_failed"})
                    self._send(e.code, e.read(), e.headers.get("Content-Type") or "application/json", keep(e.headers))
            except OSError:
                self._json(502, {"error": "PC の DayShirube（tasks.py serve）につながりません"})

        def _pack_asset(self, path: str) -> None:
            ticket, _, tail = path[len("/mobile-pack/"):].partition("/")
            entry = pack_tickets.get(ticket)
            if entry:
                device_hash, pack, deadline = entry
                asset = "/" + tail
                if (time.monotonic() < deadline and (asset in packs.FRAME_SHARED_ASSETS or asset.startswith(f"/pack-frame/{pack}/"))
                        and any(d.get("hash") == device_hash for d in _load(_dir(ws) / "devices.json", []))):
                    return self._forward("GET", asset)
            self._json(403, {"error": "パックの画面を開き直してください"})

        def do_GET(self):
            u = urlparse(self.path)
            if u.path.startswith("/mobile-pack/"):
                return self._pack_asset(u.path)
            if u.path == "/pair":
                q = parse_qs(u.query)
                if self._device():   # 登録済みなら、そのまま画面へ（鍵が一時的に通らなかったときに戻れるように）
                    if q.get("done") == ["1"]:   # just registered by approval (remote_approve)
                        return self._send(200, paired_page(ws).encode(), "text/html; charset=utf-8")
                    return self._send(303, b"", "text/plain", {"Location": "m.html"})
                code = (q.get("code") or [""])[0]
                if not code and q.get("manual") != ["1"] and self._approvable():   # no code: ask the PC instead (remote_approve)
                    return self._approve_page()
                return self._pair_page(prefill=code)   # pair?code=… のリンクなら入れておく
            if u.path == "/pair/wait":
                return self._approve_wait()
            if u.path in PUBLIC_GET and not u.query:
                return self._forward("GET", u.path, focus=False)
            dev = self._device()
            if not dev:
                if u.path.startswith("/api/"):
                    return self._json(401, {"error": "端末が登録されていません"})
                return self._send(303, b"", "text/plain", {"Location": "pair"})
            if u.path in ("/api/push/key", "/api/push/pending"):   # スマホへの通知（tools/webpush.py）
                import webpush
                if u.path == "/api/push/key":
                    import apppush
                    return self._json(200, {"key": webpush.public_key(ws), "on": webpush.subscribed(ws, dev["id"]),
                                            "cloud": apppush._cloud(ws) is not None})   # the mobile app's notifications go through Cloud
                return self._json(200, {"items": webpush.pending(ws, dev["id"])})
            if u.path == "/api/mobile-connection":
                if u.query:
                    return self._json(400, {"error": "使えない問い合わせです"})
                return self._json(200, mobile_connection(dev, ws=ws))
            if u.path in ("/", ""):
                pc = dev.get("full") and not _mobile_ua(self.headers.get("User-Agent") or "")
                return self._send(303, b"", "text/plain", {"Location": "index.html" if pc else "m.html"})
            if frame := PACK_FRAME.fullmatch(u.path):
                if not packs.mobile_screen_pack(ws, frame[1]):
                    return self._json(404, {"error": "使えるパックの画面がありません"})
                ticket = issue_pack_ticket(dev, frame[1])
                prefix = "../" * (len(u.path.split("/")) - 2)
                location = f"{prefix}mobile-pack/{ticket}{u.path}"
                return self._send(303, b"", "text/plain", {"Location": location})
            if dev.get("full") and u.path != "/m.html":   # PC の画面も許可した端末（X-Focus は画面が付けたときだけ渡す）
                if not full_ok("GET", u.path):
                    return self._json(403, {"error": "外からは使えません"})
                return self._forward("GET", self.path, focus=self.headers.get("X-Focus") == "1")
            if u.path not in ALLOW_GET and not (SKIN_CSS.fullmatch(u.path) and not u.query):
                return self._json(404, {"error": "スマホの画面からは使えません"})
            mq = parse_qs(u.query)
            if u.path == "/api/memo" and not (set(mq) == {"id"} or (set(mq) == {"id", "history"} and mq["history"] == ["1"])
                                                or (set(mq) == {"id", "v"} and re.fullmatch(r"\d{4}-\d{2}-\d{2}_\d{6}", mq["v"][0]))):   # メモ1件・その版の一覧・1つの版を読むだけ
                return self._json(403, {"error": "使えない問い合わせです"})
            q = parse_qs(u.query)
            chat_img = u.path == "/api/raw" and set(q) == {"path", "chat"} and q["chat"] == ["1"]   # チャットの返事の画像（.bridge 直下も。serve の chat_media）
            if u.path in DOC_GET and set(q) != {"path"} and not chat_img:   # 資料1件を読むだけ
                return self._json(403, {"error": "使えない問い合わせです"})
            if (u.path == "/api/docs" and set(parse_qs(u.query)) - {"rev", "fresh", "limit"}) or (u.path == "/api/docs/search" and set(parse_qs(u.query)) - {"meta"} != {"q"}):   # 資料の一覧・検索だけ
                return self._json(403, {"error": "使えない問い合わせです"})
            if u.path in ("/api/ai-sessions/count", "/api/chat-waiting", "/api/overdue", "/api/review-quick") and u.query:   # 件数だけ。問い合わせは付けない
                return self._json(403, {"error": "使えない問い合わせです"})
            if u.path == "/api/chat":   # 一覧・会話の続き・返事の途中経過だけ
                q = parse_qs(u.query)
                if set(q) - {"job", "since", "session", "through", "cache", "bot_requests"}:   # through: 引き継いだ会話を途中まで表示
                    return self._json(403, {"error": "使えない問い合わせです"})
            if u.path == "/m.html" and getattr(self, "_token", None):   # 前の SameSite=Strict のクッキーを Lax で出し直す
                secure = self.headers.get("X-Forwarded-Proto") == "https"
                return self._forward("GET", self.path, extra={"Set-Cookie": device_cookie(self._token, secure)})
            self._forward("GET", self.path, focus=u.path != "/api/data" or self.headers.get("X-Focus") == "1")

        def _body_error(self, code: int, message: str) -> None:
            self.close_connection = True
            self._json(code, {"error": message})

        def _read_post_body(self, max_bytes: int, timeout_seconds: int) -> bytes | None:
            lengths = self.headers.get_all("Content-Length", [])
            if self.headers.get("Transfer-Encoding") is not None or len(lengths) > 1:
                return self._body_error(400, "本文の形式を確認してください")
            value = lengths[0].strip(" \t") if lengths else "0"
            if not re.fullmatch(r"[0-9]+", value):
                return self._body_error(400, "本文の長さが正しくありません")
            digits = value.lstrip("0") or "0"
            if len(digits) > len(str(max_bytes)) or int(digits) > max_bytes:
                return self._body_error(413, "大きすぎます")
            remaining = int(digits)
            if remaining == 0:
                return b""

            deadline = time.monotonic() + timeout_seconds
            previous_timeout = self.connection.gettimeout()
            failure = (400, "本文を最後まで受け取れませんでした")
            with io.BytesIO() as body:
                try:
                    while remaining:
                        seconds_left = deadline - time.monotonic()
                        if seconds_left <= 0:
                            raise TimeoutError
                        self.connection.settimeout(seconds_left)
                        # read1 は下のストリームを高々1回だけ読む。各読み取りの前に残り時間を計算する。
                        chunk = self.rfile.read1(min(remaining, 64 * 1024))
                        if not chunk:
                            break
                        body.write(chunk)
                        remaining -= len(chunk)
                    if remaining == 0:
                        return body.getvalue()
                except TimeoutError:
                    failure = (408, "本文の受信時間を超えました")
                finally:
                    self.connection.settimeout(previous_timeout)
            return self._body_error(*failure)

        def do_POST(self):
            u = urlparse(self.path)
            big = self.headers.get("X-Focus") == "1" and (u.path == "/api/chat" or u.path.startswith("/api/recording")) and self._device()
            if u.path == "/api/chat-file":   # ファイルの添付（本文はファイルそのもの）
                big = self.headers.get("X-Focus") == "1" and self._device()
            max_bytes = (MAX_FILE_BODY if u.path == "/api/chat-file" else MAX_CHAT_BODY) if big else MAX_BODY
            raw = self._read_post_body(max_bytes, UPLOAD_READ_TIMEOUT if big else BODY_READ_TIMEOUT)
            if raw is None:
                return
            if u.path == "/pair/request":
                return self._approve_request(raw)
            if u.path == "/pair":
                f = {k: v[0] for k, v in parse_qs(raw.decode("utf-8", "replace")).items()}
                try:
                    token = pair(ws, f.get("code", ""), f.get("name", ""))
                except ValueError as ex:
                    time.sleep(1)   # 総当たりを遅くする
                    return self._pair_page(str(ex), 400)
                secure = "; Secure" if self.headers.get("X-Forwarded-Proto") == "https" else ""
                return self._send(200, paired_page(ws).encode(), "text/html; charset=utf-8",   # moves on to m.html by itself
                                  {"Set-Cookie": device_cookie(token, secure), "Cache-Control": "no-store"})
            # 他サイトからの書き込みを防ぐ: 独自ヘッダ必須（クッキーは Lax なので、ほかのアプリのリンクから開いても送られる）
            if self.headers.get("X-Focus") != "1":
                return self._json(403, {"error": "forbidden"})
            dev = self._device()
            if not dev:
                return self._json(401, {"error": "端末が登録されていません"})
            if u.path == "/api/phone-ai":
                try:
                    req = json.loads(raw)
                except (ValueError, RecursionError):
                    return self._json(400, {"error": "invalid_request"})
                # Bind the request to the authenticated device, never a browser-supplied ID.
                return self._forward("POST", u.path, json.dumps([dev["id"], req]).encode())
            if u.path == "/api/phone-transfer":
                from phone_import import prepare
                try:
                    method, target, payload = prepare(raw)
                except (ValueError, TypeError, RecursionError):
                    return self._json(400, {"error": "invalid_import"})
                return self._forward(method, target, payload, phone_import=True)
            if u.path.startswith("/api/push/"):   # スマホへの通知の登録・試し・予約（PC の画面も許可した端末でも同じ）
                return self._push_post(u.path, raw, dev)
            if dev.get("full"):   # PC の画面も許可した端末
                return self._full_post(u, raw)
            if u.path == "/api/chat-file":   # 名前だけ渡す（置き場所・中身の検査は serve の chat_files.save）
                q = parse_qs(u.query)
                if set(q) != {"name"} or not raw:
                    return self._json(400, {"error": "使えない問い合わせです"})
                name = q["name"][0][:200]
                return self._forward("POST", "/api/chat-file?name=" + quote(name), raw, ctype="application/octet-stream")
            try:
                body = json.loads(raw or b"{}")
            except ValueError:
                return self._json(400, {"error": "JSON ではありません"})
            ok = _post_ok(u.path, body) if isinstance(body, dict) else None
            if ok is None:
                return self._json(403, {"error": "スマホの画面からは使えない操作です"})
            self._forward("POST", u.path, json.dumps(ok, ensure_ascii=False).encode())

        def _push_post(self, path: str, raw: bytes, dev: dict) -> None:
            import webpush
            try:
                body = json.loads(raw or b"{}")
            except ValueError:
                body = None
            if not isinstance(body, dict):
                return self._json(400, {"error": "JSON ではありません"})
            if path == "/api/push/subscribe" and "apns" in body:   # the DayShirube mobile app (tools/apppush.py)
                if not webpush.subscribe_app(ws, dev["id"], body):
                    return self._json(400, {"error": "この通知の送り先には送れません"})
                return self._json(200, {"ok": True})
            if path == "/api/push/subscribe":
                if not webpush.subscribe(ws, dev["id"], body.get("endpoint")):
                    return self._json(400, {"error": "この通知の送り先には送れません"})
                return self._json(200, {"ok": True})
            if path == "/api/push/unsubscribe":
                return self._json(200, {"ok": True, "removed": webpush.unsubscribe(ws, dev["id"])})
            if path == "/api/push/test":
                return self._json(200, {"ok": True, "sent": webpush.test(ws, dev["id"])})
            if path == "/api/push/schedule":   # パックの窓口 notify.at（js/mobile/pack.js が tag の頭にパックの id を付ける）
                if not set(body) <= {"tag", "at", "title", "body"} or not isinstance(body.get("tag"), str):
                    return self._json(400, {"error": "使えない問い合わせです"})
                if not webpush.schedule(ws, body["tag"], body.get("at"), body.get("title", ""), body.get("body", "")):
                    return self._json(400, {"error": "予約できない時刻です"})
                return self._json(200, {"ok": True})
            return self._json(404, {"error": "使えない操作です"})

        def _full_post(self, u, raw: bytes) -> None:
            if not full_ok("POST", u.path):
                return self._json(403, {"error": "外からは使えない操作です"})
            ctype = self.headers.get("Content-Type") or "application/json"
            if u.path == "/api/chat" and raw:   # 外からは「おまかせ」にしない
                try:
                    body = json.loads(raw)
                except ValueError:
                    return self._json(400, {"error": "JSON ではありません"})
                if isinstance(body, dict) and "message" in body:
                    body["mode"] = "safe"
                    raw = json.dumps(body, ensure_ascii=False).encode()
            self._forward("POST", self.path, raw or None, ctype=ctype)

    return H


def serve(ws: Path, port: int, serve_port: int, host: str) -> None:
    if host not in ("127.0.0.1", "localhost", "::1"):
        print(f"注意: {host} で待ち受けます。通信は暗号化されません（Tailscale などの HTTPS の後ろに置くのがおすすめ）")
    with ThreadingHTTPServer((host, port), make_handler(ws, serve_port)) as httpd:
        print(f"スマホの入口: http://{host}:{port}/ → PC の DayShirube（localhost:{serve_port}）\n"
              f"端末の登録: python3 tools/remote.py pair（Tailscale なら `tailscale serve --bg {port}`）")
        httpd.serve_forever()


# ================= serve の中で動かす（設定の画面から入れたり切ったりする） =================
DEFAULT_PORT = 8766
_BG: dict = {"httpd": None, "cloud": None, "pairing": None, "error": "", "port": int(os.environ.get("BRIDGE_REMOTE_PORT") or DEFAULT_PORT)}   # 試しで別の番号にするときだけ環境変数
_CLOUD_ACTION_LOCK = threading.Lock()


def _prefs(ws: Path) -> dict:
    import yaml
    try:
        p = (yaml.safe_load((ws / "data" / "profile.yaml").read_text(encoding="utf-8")) or {}).get("preferences") or {}
    except (OSError, ValueError):
        p = {}
    return {"remote": bool(p.get("remote")), "remote_cloud": bool(p.get("remote_cloud"))}


def ensure(ws: Path, serve_port: int) -> None:
    """profile.yaml の preferences.remote・remote_cloud に合わせて、入口と Cloud へのつなぎを起動・停止する（serve から数秒おき）。"""
    want = _prefs(ws)
    with _LOCK:
        httpd = _BG["httpd"]
        if want["remote"] and not httpd:
            try:
                httpd = ThreadingHTTPServer(("127.0.0.1", _BG["port"]), make_handler(ws, serve_port))
                threading.Thread(target=httpd.serve_forever, daemon=True).start()
                _BG["httpd"], _BG["error"] = httpd, ""
            except OSError as ex:   # 手で remote.py serve を動かしているなど
                _BG["error"] = f"入口を起動できません（ポート {_BG['port']}: {ex.strerror or ex}）"
        if not want["remote"] and httpd:
            httpd.shutdown(); httpd.server_close()
            _BG["httpd"] = httpd = None
        # DayShirube Cloud の入口に直接つなぐ（自前の中継。tools/cloud_link.py）
        import cloud_link
        cloud, conf = _BG["cloud"], cloud_link.load(ws)
        cloud_on = want["remote"] and want["remote_cloud"] and bool(httpd) and bool(conf)
        if cloud and (not cloud_on or cloud.conf != conf):   # オフにした・つなぎ直した（鍵が変わった）
            import relay_link
            relay_link.close(cloud)
            _BG["cloud"] = cloud = None
        if cloud_on and not cloud:
            _BG["cloud"] = cloud_link.start(ws, _BG["port"], log=lambda m: sys.stderr.write(m + "\n"))


def run_in_serve(ws: Path, serve_port: int, every: float = 5) -> None:
    """tasks.py serve のスレッドで動かす。設定の変更は数秒で反映する。"""
    while True:
        try:
            ensure(ws, serve_port)
        except Exception as ex:   # 入口の失敗で serve を止めない
            _BG["error"] = str(ex)[:200]
        if _BG["httpd"]:
            try:
                import webpush
                webpush.tick(ws)   # 時刻が来たスマホへの通知を送る
            except Exception as ex:
                sys.stderr.write(f"[remote] 通知を送れませんでした: {ex}\n")
        time.sleep(every)


def status(ws: Path) -> dict:
    """設定の画面（/api/remote）に出す状態。鍵の値は返さない。"""
    import remote_approve
    # Take one snapshot so a successful registration never looks like an expired code.
    with _LOCK:
        pend = _load(_dir(ws) / "pair.json", None)
        devices = _load(_dir(ws) / "devices.json", [])
    return {**_prefs(ws), "running": bool(_BG["httpd"]), "port": _BG["port"], "error": _BG["error"],
            **_cloud_status(ws),
            "pair_expires": pend.get("expires") if pend and time.time() < pend.get("expires", 0) else None,
            "approve": remote_approve.status(ws),   # registration by approval: requests waiting for Allow
            "devices": [{k: d.get(k) for k in ("id", "name", "created", "last_seen", "full")} for d in devices]}


def get_pairing(ws: Path) -> dict | None:
    """結びつけの途中（コードを出して、相手の承認待ち）。serve が入れ替わっても続くようにファイルにも置く。"""
    pend = _BG["pairing"]
    if pend is None:
        pend = _load(_dir(ws) / "cloud_pair.json", None)
    if pend and time.time() >= pend.get("expires", 0):
        pend = None
        _set_pairing(ws, None)
    _BG["pairing"] = pend
    return pend


def _set_pairing(ws: Path, pend: dict | None) -> None:
    _BG["pairing"] = pend
    f = _dir(ws) / "cloud_pair.json"
    if pend:
        _save(f, pend)
    else:
        f.unlink(missing_ok=True)


def _cloud_status(ws: Path) -> dict:
    import cloud_link
    conf, cloud, pend = cloud_link.load(ws) or {}, _BG["cloud"], get_pairing(ws)
    expires = conf.get("key_expires")
    key_id = conf.get("key_id")
    return {"cloud_ready": bool(conf), "cloud_url": cloud_link.browser_url(conf["url"]) if conf else None, "cloud_user": conf.get("user"),
            "cloud_key_id": key_id[:8] if isinstance(key_id, str) else None,
            "cloud_key_expires": expires if isinstance(expires, int) else None,
            "cloud_key_rejected": bool(cloud and cloud.conf == conf and cloud.key_rejected),
            "cloud_connected": bool(cloud and cloud.connected), "cloud_error": (cloud.error if cloud else ""),
            "cloud_pairing": {"code": pend["code"], "expires": pend["expires"], "verify_url": cloud_link.browser_url(pend["verify_url"])}
            if pend and time.time() < pend["expires"] else None}


def _cloud_action(ws: Path, req: dict, serve_port: int) -> dict:
    """設定の「クラウドにつなぐ」: cloud_start（入口にコードを出してもらう）・cloud_poll（結びついたか）・cloud_forget（外す）。"""
    import cloud_link
    act = req.get("action")
    if act == "cloud_start":
        d = cloud_link.start_pairing(str(req.get("url") or ""))
        _set_pairing(ws, {"enable_mobile": req.get("enable_mobile", True), "url": d["url"], "poll": d["poll"], "code": d["code"],
                          "verify_url": cloud_link.link_url(d, new=bool(req.get("new"))),
                          "expires": time.time() + int(d.get("expires_in") or 600)})
    elif act == "cloud_poll":
        pend = get_pairing(ws)
        if pend:
            st = cloud_link.poll_pairing(ws, pend["url"], pend["poll"])
            if st == "ok" and pend.get("enable_mobile", True):   # スマホの接続操作で始めたときだけ、スマホから使う入口を入れる
                import settings
                for key in ("remote", "remote_cloud"):   # remote_cloud だけでは入口が動かない（ensure は両方を見る）
                    settings.set_value(ws / "data" / "profile.yaml", ["preferences", key], "true")
            if st != "pending":   # スイッチを入れてから片付ける（途中で止まっても、次の poll でやり直せる）
                _set_pairing(ws, None)
            if st == "ok":
                ensure(ws, serve_port)
            return {"remote": status(ws), "cloud_result": st}
    elif act == "cloud_cancel":   # コードを出したのをやめる（出し直すときは cloud_start をもう一度）
        _set_pairing(ws, None)
    elif act == "cloud_forget":
        cloud_link.forget(ws)
        ensure(ws, serve_port)
    return {"remote": status(ws)}


def action(ws: Path, req: dict) -> dict:
    """設定の画面から: {"action": "pair"} でコードを出す・{"action": "revoke", "id": …}・{"pref": "remote"|"remote_cloud", "value": bool}"""
    import settings
    if str(req.get("action") or "").startswith("cloud_"):
        with _CLOUD_ACTION_LOCK:
            return _cloud_action(ws, req, int(req.get("serve_port") or 8765))
    if req.get("pref") in ("remote", "remote_cloud"):
        settings.set_value(ws / "data" / "profile.yaml", ["preferences", req["pref"]], "true" if req.get("value") else "false")
        ensure(ws, int(req.get("serve_port") or 8765))
        return {"remote": status(ws)}
    import remote_approve
    if req.get("action") == "pair":
        # A code (QR) and, for the app, registration by approval (remote_approve) open together.
        if req.get("setup"):
            # Only this registration should trigger the wizard's success state.
            device_id = secrets.token_hex(8)
            code = new_code(ws, device_id=device_id)
            remote_approve.open_window(ws, device_id)
            return {"remote": status(ws), "code": code, "device_id": device_id}
        code = new_code(ws)
        remote_approve.open_window(ws)
        return {"remote": status(ws), "code": code}
    if req.get("action") == "cancel_setup_pair":
        with _LOCK:
            path = _dir(ws) / "pair.json"
            pending = _load(path, None)
            if pending and pending.get("device_id") and pending["device_id"] == req.get("device_id"):
                path.unlink(missing_ok=True)
            if req.get("device_id"):
                remote_approve.close_locked(ws, str(req["device_id"]))
        return {"remote": status(ws)}
    if req.get("action") in ("approve", "deny"):   # from the PC screen only (/api/remote is not reachable from outside)
        if not remote_approve.decide(ws, str(req.get("id") or ""), req["action"] == "approve"):
            raise ValueError("その申請はありません")
        return {"remote": status(ws)}
    if req.get("action") == "full":   # 端末に PC の画面も許可する・やめる
        if not set_full(ws, str(req.get("id") or ""), bool(req.get("value"))):
            raise ValueError("その端末はありません")
        return {"remote": status(ws)}
    if req.get("action") == "revoke":
        n = revoke(ws, str(req.get("id") or ""))
        if not n:
            raise ValueError("その端末はありません")
        return {"remote": status(ws)}
    raise ValueError("pref・action のどれかを指定してください")


def main() -> int:
    ap = argparse.ArgumentParser(description="スマホから外で Bridge を開くための入口")
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("serve")
    s.add_argument("--port", type=int, default=8766)
    s.add_argument("--serve-port", type=int, default=8765)
    s.add_argument("--host", default="127.0.0.1")
    sub.add_parser("pair")
    rc = sub.add_parser("review-code", help="reusable code for app review (demo workspace only)")
    rc.add_argument("--off", action="store_true")
    sub.add_parser("devices")
    r = sub.add_parser("revoke")
    r.add_argument("id")
    a = ap.parse_args()
    ws = _workspace()
    if a.cmd == "serve":
        serve(ws, a.port, a.serve_port, a.host)
    elif a.cmd == "pair":
        c = new_code(ws)
        print(f"コード: {c[:4]} {c[4:]}（8桁の数字。10分・{PAIR_TRIES}回まで）\nスマホで入口（m.html）を開いて入れてください")
    elif a.cmd == "review-code":
        c = review_code(ws, not a.off)
        print(f"Review code: {c} (reusable until `review-code --off`)" if c else "Review code turned off")
    elif a.cmd == "devices":
        devs = _load(_dir(ws) / "devices.json", [])
        for d in devs:
            print(f"{d['id']}  {d['name']:<16} 登録 {d['created'][:16]}  最後 {(d.get('last_seen') or '—')[:16]}")
        if not devs:
            print("登録した端末はありません")
    elif a.cmd == "revoke":
        n = revoke(ws, a.id)
        print(f"{n} 台の鍵を無効にしました" if n else "その端末はありません")
    return 0


if __name__ == "__main__":
    sys.exit(main())
