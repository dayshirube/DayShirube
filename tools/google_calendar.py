"""ローカルの認証情報で Google カレンダーの予定を読み取る。時間割の書き出し（push_day）は、書き込みの権限で認証したときだけ動く。"""
from __future__ import annotations

import datetime as dt
import json
import logging
import os
import re
import tempfile
import threading
import time
from collections import defaultdict
from hashlib import sha256
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

TOKEN_URL = "https://oauth2.googleapis.com/token"
EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events"
TOKEN_FIELDS = ("client_id", "client_secret", "refresh_token")
_lock = threading.Lock()
_tokens: dict[tuple, tuple[str, float]] = {}
_links_lock = threading.Lock()


class CalendarError(RuntimeError):
    pass


def _request(url: str, params: dict, token: str = "") -> dict:
    encoded = urlencode(params)
    if token:
        req = Request(url + "?" + encoded, headers={"Authorization": f"Bearer {token}"})
    else:
        req = Request(url, data=encoded.encode(), headers={"Content-Type": "application/x-www-form-urlencoded"})
    try:
        with urlopen(req, timeout=10) as response:
            return json.load(response)
    except HTTPError as ex:
        detail = {}
        try:
            detail = json.load(ex)
        except (ValueError, OSError):
            pass
        error = detail.get("error") if isinstance(detail, dict) else None
        if isinstance(error, dict):
            entries = [
                entry
                for key in ("errors", "details")
                if isinstance(error.get(key), list)
                for entry in error[key]
                if isinstance(entry, dict)
            ]
            reasons = [entry.get("reason") for entry in entries]
        else:
            reasons = [error]
        safe_reasons = sorted({
            reason for reason in reasons
            if isinstance(reason, str) and re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,63}", reason)
        })
        operation = {
            TOKEN_URL: "oauth_token",
            EVENTS_URL: "list_events",
            TOKENINFO_URL: "token_info",
        }.get(url, "other")
        logging.getLogger(__name__).warning(
            "%s Google Calendar request failed: operation=%s status=%d reasons=%s",
            dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
            operation, ex.code, ",".join(safe_reasons) or "unknown",
        )
        if error in ("invalid_grant", "invalid_client", "unauthorized_client"):
            raise CalendarError("Googleの認証が失効しています。再認証が必要です") from None
        if ex.code in (401, 403):
            raise CalendarError("予定の読み取り権限を確認してください") from None
        raise CalendarError(f"Googleカレンダーに接続できませんでした（HTTP {ex.code}）") from None
    except (URLError, TimeoutError, ValueError):
        raise CalendarError("Googleカレンダーから応答を取得できませんでした") from None


def _access_token(account: dict) -> str:
    key = tuple(account[field] for field in TOKEN_FIELDS)
    with _lock:
        token, expiry = _tokens.get(key, ("", 0))
        if time.monotonic() >= expiry:
            result = _request(TOKEN_URL, {**dict(zip(TOKEN_FIELDS, key)), "grant_type": "refresh_token"})
            token = result.get("access_token")
            if not token:
                raise CalendarError("Googleからアクセストークンを取得できませんでした")
            _tokens[key] = token, time.monotonic() + max(0, int(result.get("expires_in", 0)) - 60)
        return token


def _events(account: dict, start: dt.datetime, end: dt.datetime) -> list[dict]:
    params = {
        "timeMin": start.isoformat(),
        "timeMax": end.isoformat(),
        "singleEvents": "true",
        "orderBy": "startTime",
        "maxResults": 250,
        "fields": "nextPageToken,items(id,status,summary,start,end,htmlLink,transparency,eventType,attendees(self,responseStatus),extendedProperties/private)",
    }
    token = _access_token(account)
    result = []
    while True:
        page = _request(EVENTS_URL, params, token)
        result.extend(page.get("items", []))
        next_page = page.get("nextPageToken")
        if not next_page:
            return result
        params["pageToken"] = next_page


def _event_segments(event: dict, start: dt.datetime, end: dt.datetime):
    if event.get("status") == "cancelled":
        return
    a, b = event.get("start", {}), event.get("end", {})
    all_day = "date" in a
    zone = start.tzinfo
    try:
        if all_day:
            first = dt.datetime.combine(dt.date.fromisoformat(a["date"]), dt.time.min, zone)
            last = dt.datetime.combine(dt.date.fromisoformat(b["date"]), dt.time.min, zone)
        else:
            first = dt.datetime.fromisoformat(a["dateTime"].replace("Z", "+00:00")).astimezone(zone)
            last = dt.datetime.fromisoformat(b["dateTime"].replace("Z", "+00:00")).astimezone(zone)
    except (KeyError, ValueError, TypeError):
        return
    first, last = max(first, start), min(last, end)
    day = first.date()
    while first < last and day <= last.date():
        midnight = dt.datetime.combine(day, dt.time.min, zone)
        next_midnight = midnight + dt.timedelta(days=1)
        if midnight >= last:
            break
        yield day.isoformat(), {
            "start": None if all_day else max(midnight, first).strftime("%H:%M"),
            "end": None if all_day else "24:00" if last >= next_midnight else last.strftime("%H:%M"),
        }
        day += dt.timedelta(days=1)


def credentials_path(directory: Path) -> Path:
    config = directory / "google-calendar" / "credentials.json"
    key = sha256(os.fsencode(directory.parent.resolve())).hexdigest()
    legacy = Path.home() / ".config" / "bridge" / "google-calendar" / f"{key}.json"
    return legacy if legacy.is_file() and not config.is_file() else config


def calendar_range(directory: Path, first: str, stop: str, timezone: str | dt.tzinfo) -> dict:
    config = credentials_path(directory)
    if not config.is_file():
        return {"configured": False, "days": {}}
    try:
        first_day, stop_day = dt.date.fromisoformat(first), dt.date.fromisoformat(stop)
        zone = timezone if isinstance(timezone, dt.tzinfo) else ZoneInfo(timezone)
    except (KeyError, ValueError):
        raise ValueError("日付またはタイムゾーンが不正です") from None
    if not 1 <= (stop_day - first_day).days <= 42:
        raise ValueError("取得期間は1日から42日までです")
    start = dt.datetime.combine(first_day, dt.time.min, zone)
    end = dt.datetime.combine(stop_day, dt.time.min, zone)
    try:
        accounts = json.loads(config.read_text(encoding="utf-8"))["accounts"]
        if not isinstance(accounts, list) or not accounts or not all(
            isinstance(a, dict) and all(isinstance(a.get(k), str) and a[k] for k in TOKEN_FIELDS)
            for a in accounts
        ):
            raise ValueError("invalid accounts")
    except (OSError, ValueError, KeyError, TypeError):
        return {"configured": True, "days": {}, "errors": ["認証ファイルを読み取れません"] }
    days, errors = defaultdict(list), []
    for index, account in enumerate(accounts, 1):
        try:
            events = _events(account, start, end)
        except CalendarError as ex:
            errors.append(f"アカウント {index}：{ex}")
            continue
        for event in events:
            event_id = event.get("id")
            if not event_id or ((event.get("extendedProperties") or {}).get("private") or {}).get(PUSH_MARK):
                continue   # Bridge が時間割から書き出した予定は、時間割と二重になるので出さない
            account_id = account.get("id") or account["client_id"]
            key = sha256(json.dumps([account_id, event_id]).encode()).hexdigest()
            href = event.get("htmlLink") or ""
            url = urlsplit(href)
            is_calendar = url.hostname == "calendar.google.com" or (
                url.hostname == "www.google.com" and url.path.startswith("/calendar/")
            )
            link = href if url.scheme == "https" and is_calendar else ""
            busy = (event.get("transparency") != "transparent"
                    and event.get("eventType") != "workingLocation"
                    and not any(a.get("self") and a.get("responseStatus") == "declined"
                                for a in event.get("attendees", [])))
            for day, times in _event_segments(event, start, end):
                days[day].append({**times, "key": key, "title": event.get("summary") or "（タイトルなし）",
                                  "link": link, "busy": busy})
    for entries in days.values():
        entries.sort(key=lambda e: e["start"] or "")
    return {"configured": True, "days": dict(days), "errors": errors}


def event_links(directory: Path, event: str, action: str = "", target: dict | None = None) -> list[dict]:
    if not isinstance(event, str) or not re.fullmatch(r"[a-f0-9]{64}", event):
        raise ValueError("予定の識別子が不正です")
    folder = directory / "google-calendar"
    if not credentials_path(directory).is_file():
        raise ValueError("Google カレンダーが設定されていません")
    path = folder / "links.json"
    with _links_lock:
        try:
            records = json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            records = {}
        links = records.get(event, [])
        if not action:
            return links
        if action not in ("add", "remove") or target is None:
            raise ValueError("操作が不明です")
        filtered = [x for x in links if (x["kind"], x["target"]) != (target["kind"], target["target"])]
        if action == "add":
            filtered.append(target)
        if filtered:
            records[event] = filtered
        else:
            records.pop(event, None)
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=folder, delete=False) as out:
            temp = Path(out.name)
            try:
                json.dump(records, out, ensure_ascii=False, indent=2)
                out.close()
                temp.replace(path)
            finally:
                temp.unlink(missing_ok=True)
        return filtered


# ---- 時間割を Google カレンダーへ書き出す ----
# Bridge が作った予定には private の印（bridgeDay=日付）を付け、その印のある予定だけを作り直す。本人や他の人が作った予定には触らない。
TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo"
PUSH_MARK = "bridgeDay"
WRITE_SCOPES = ("https://www.googleapis.com/auth/calendar", "https://www.googleapis.com/auth/calendar.events",
                "https://www.googleapis.com/auth/calendar.events.owned")
NEED_WRITE = "Google カレンダーへ書き込む権限がありません。calendar.events の権限で認証し直してください（docs/screens.md の「時間割を Google カレンダーへ」）"


def _accounts(directory: Path, *, legacy_read: bool = False) -> list[dict]:
    config = credentials_path(directory) if legacy_read else directory / "google-calendar" / "credentials.json"
    if not config.is_file():
        raise CalendarError("Google カレンダーが未設定です（.bridge/google-calendar/credentials.json がありません）")
    try:
        accounts = json.loads(config.read_text(encoding="utf-8"))["accounts"]
        if not isinstance(accounts, list) or not accounts or not all(
            isinstance(a, dict) and all(isinstance(a.get(k), str) and a[k] for k in TOKEN_FIELDS) for a in accounts
        ):
            raise ValueError
    except (OSError, ValueError, KeyError, TypeError):
        raise CalendarError("認証ファイルを読み取れません") from None
    return accounts


def _call(method: str, url: str, token: str, params: dict | None = None, body: dict | None = None) -> dict:
    req = Request(url + ("?" + urlencode(params) if params else ""), method=method,
                  data=json.dumps(body).encode() if body is not None else None,
                  headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    try:
        with urlopen(req, timeout=10) as response:
            raw = response.read()
            return json.loads(raw) if raw else {}
    except HTTPError as ex:
        if ex.code in (404, 410) and method == "DELETE":   # もう消えている
            return {}
        if ex.code in (401, 403):
            raise CalendarError(NEED_WRITE) from None
        raise CalendarError(f"Googleカレンダーに書き込めませんでした（HTTP {ex.code}）") from None
    except (URLError, TimeoutError, ValueError):
        raise CalendarError("Googleカレンダーから応答を取得できませんでした") from None


def write_status(directory: Path) -> list[dict]:
    """アカウントの登録名と、時間割を書き出せる権限を返す。"""
    try:
        accounts = _accounts(directory, legacy_read=True)
    except CalendarError as ex:
        return [{"index": 0, "writable": False, "error": str(ex)}]
    out = []
    local_credentials = (directory / "google-calendar" / "credentials.json").is_file()
    for i, account in enumerate(accounts, 1):
        label = account.get("id")
        row = {"index": i, "label": label if isinstance(label, str) else ""}
        try:
            scope = _request(TOKENINFO_URL, {"access_token": _access_token(account)}).get("scope", "").split()
            out.append({**row, "writable": local_credentials and any(x in scope for x in WRITE_SCOPES), "error": ""})
        except CalendarError as ex:
            out.append({**row, "writable": False, "error": str(ex)})
    return out


def _push_fields(e: dict) -> tuple:
    stamp = lambda x: dt.datetime.fromisoformat((x or {}).get("dateTime", "1970-01-01T00:00:00+00:00").replace("Z", "+00:00"))
    return (stamp(e.get("start")), stamp(e.get("end")), e.get("summary") or "", e.get("description") or "")


def push_day(directory: Path, day: dt.date, blocks: list[dict], account: int = 1, dry: bool = False) -> dict:
    """その日の時間割の枠（{start, end, title, body}。時刻は "HH:MM"）を、primary のカレンダーにそろえる。
    印（bridgeDay）のある予定のうち、枠と同じものは残し、違うものは消して、足りない枠を作る。返り値: {added, removed, kept}"""
    accounts = _accounts(directory)
    if not 1 <= account <= len(accounts):
        raise CalendarError(f"アカウント {account} がありません（credentials.json の accounts は {len(accounts)} 件）")
    zone = dt.datetime.now().astimezone().tzinfo
    want = []
    for b in blocks:
        try:
            (sh, sm), (eh, em) = (map(int, b[k].split(":")) for k in ("start", "end"))
        except (KeyError, ValueError):
            continue
        start = dt.datetime.combine(day, dt.time.min, zone) + dt.timedelta(hours=sh, minutes=sm)
        end = dt.datetime.combine(day, dt.time.min, zone) + dt.timedelta(hours=eh, minutes=em)
        if end <= start:   # 日をまたぐ枠
            end += dt.timedelta(days=1)
        want.append({"summary": b.get("title") or "（タイトルなし）", "description": b.get("body") or "",
                     "start": {"dateTime": start.isoformat()}, "end": {"dateTime": end.isoformat()},
                     "extendedProperties": {"private": {PUSH_MARK: day.isoformat()}}})
    token = _access_token(accounts[account - 1])
    have, params = [], {"privateExtendedProperty": f"{PUSH_MARK}={day.isoformat()}", "singleEvents": "true", "showDeleted": "false",
                        "maxResults": 250, "fields": "nextPageToken,items(id,status,summary,description,start,end)"}
    while True:
        page = _call("GET", EVENTS_URL, token, params)
        have += [e for e in page.get("items", []) if e.get("status") != "cancelled" and e.get("id")]
        if not page.get("nextPageToken"):
            break
        params["pageToken"] = page["nextPageToken"]
    rest = list(want)
    remove = []
    for e in have:
        same = next((w for w in rest if _push_fields(w) == _push_fields(e)), None)
        if same:
            rest.remove(same)
        else:
            remove.append(e)
    result = {"added": len(rest), "removed": len(remove), "kept": len(have) - len(remove)}
    if dry:
        return result
    for e in remove:
        _call("DELETE", f"{EVENTS_URL}/{e['id']}", token)
    for w in rest:
        _call("POST", EVENTS_URL, token, body=w)
    return result


# ---- 書き込みの権限で認証し直す（tasks.py gcal auth [番号]） ----
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
AUTH_SCOPE = "https://www.googleapis.com/auth/calendar.events"   # 予定の読み書き（カレンダーの設定や共有は触れない）


def authorize(directory: Path, account: int = 1, wait_sec: int = 300, say=print) -> None:
    """ブラウザで Google の同意画面を開き、戻ってきたコードから refresh_token を取り直して credentials.json に書く。
    client_id・client_secret は今のものを使う（OAuth クライアントの種類が「デスクトップ アプリ」であること）。"""
    import os
    import secrets
    import webbrowser
    from http.server import BaseHTTPRequestHandler, HTTPServer
    from urllib.parse import parse_qs

    accounts = _accounts(directory)
    if not 1 <= account <= len(accounts):
        raise CalendarError(f"アカウント {account} がありません（credentials.json の accounts は {len(accounts)} 件）")
    target, state, got = accounts[account - 1], secrets.token_urlsafe(24), {}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            q = parse_qs(urlsplit(self.path).query)
            ok = (q.get("state") or [""])[0] == state and bool(q.get("code"))
            if ok or q.get("error"):
                got.update(code=(q.get("code") or [""])[0] if ok else "", error=(q.get("error") or [""])[0])
            self.send_response(200 if ok else 400)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.end_headers()
            self.wfile.write(("認証できました。このタブを閉じて、ターミナルに戻ってください。" if ok else "認証できませんでした。").encode())

        def log_message(self, *a):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    server.timeout = 1
    redirect = f"http://127.0.0.1:{server.server_address[1]}"
    url = AUTH_URL + "?" + urlencode({"client_id": target["client_id"], "redirect_uri": redirect, "response_type": "code",
                                      "scope": AUTH_SCOPE, "access_type": "offline", "prompt": "consent", "state": state,
                                      **({"login_hint": target["id"]} if "@" in str(target.get("id") or "") else {})})   # id がメールなら、そのアカウントを選んだ状態で開く
    say(f"アカウント {account}（{target.get('id') or '名前なし'}）を認証します。ブラウザでは、このアカウントを選んでください"
        "（別のアカウントだと「client_user_mismatch」で止まります）。\nブラウザが開かなければ、次の URL を開いてください:\n" + url)
    try:
        webbrowser.open(url)
    except Exception:
        pass
    end = time.monotonic() + wait_sec
    try:
        while not got and time.monotonic() < end:
            server.handle_request()
    finally:
        server.server_close()
    if not got.get("code"):
        raise CalendarError("認証が取り消されました" if got.get("error") else "時間内に認証が終わりませんでした")
    result = _request(TOKEN_URL, {"client_id": target["client_id"], "client_secret": target["client_secret"], "code": got["code"],
                                  "grant_type": "authorization_code", "redirect_uri": redirect})
    if not result.get("refresh_token"):
        raise CalendarError("Google から refresh_token を受け取れませんでした")
    config = directory / "google-calendar" / "credentials.json"
    data = json.loads(config.read_text(encoding="utf-8"))
    data["accounts"][account - 1]["refresh_token"] = result["refresh_token"]
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=config.parent, delete=False) as tmp:   # 作られるファイルは本人だけが読める（0600）
        json.dump(data, tmp, ensure_ascii=False, indent=2)
    os.replace(tmp.name, config)
    with _lock:
        _tokens.clear()


# ---- スマホからの一言メモ（題が「メモ」で始まる予定を、Bridge のメモ帳に取り込む） ----
MEMO_MARK = "bridgeMemo"   # 取り込んだ予定に付ける印（残す設定のとき。もう一度取り込まないため）


def memo_events(directory: Path, prefix: str, account: int = 1, days: int = 3) -> list[dict]:
    """前後 days 日の予定のうち、題が prefix で始まり、まだ取り込んでいないもの: [{id, text, note, when, summary}]。
    text＝題から prefix と区切り（: ：スペースなど）を除いたもの、note＝説明。Bridge が時間割から書いた予定は対象外"""
    accounts = _accounts(directory)
    if not 1 <= account <= len(accounts):
        raise CalendarError(f"アカウント {account} がありません（credentials.json の accounts は {len(accounts)} 件）")
    token = _access_token(accounts[account - 1])
    now = dt.datetime.now().astimezone()
    params = {"timeMin": (now - dt.timedelta(days=days)).isoformat(), "timeMax": (now + dt.timedelta(days=days)).isoformat(),
              "singleEvents": "true", "maxResults": 250,
              "fields": "nextPageToken,items(id,status,summary,description,start,created,extendedProperties/private)"}
    out = []
    while True:
        page = _call("GET", EVENTS_URL, token, params)
        for e in page.get("items", []):
            private = (e.get("extendedProperties") or {}).get("private") or {}
            title = (e.get("summary") or "").strip()
            if e.get("status") == "cancelled" or not e.get("id") or private.get(PUSH_MARK) or private.get(MEMO_MARK):
                continue
            if not title.lower().startswith(prefix.lower()):
                continue
            note = re.sub(r"(?s)<[^>]+>", "", re.sub(r"(?i)<br\s*/?>|</p>|</div>", "\n", e.get("description") or "")).strip()
            text = title[len(prefix):].lstrip(" 　:：・、,-–—").strip()
            if not text and not note:   # 題が「メモ」だけ（書いている途中かもしれない）は、まだ取り込まない
                continue
            start = e.get("start") or {}
            out.append({"id": e["id"], "summary": title, "text": text, "note": note,
                        "when": (start.get("dateTime") or start.get("date") or "")[:16].replace("T", " ")})
        if not page.get("nextPageToken"):
            return out
        params["pageToken"] = page["nextPageToken"]


def memo_event_done(directory: Path, event_id: str, summary: str, account: int = 1, keep: bool = False) -> None:
    """取り込んだ予定を片づける。keep なら消さずに、題の頭に ✓ と印を付けて残す"""
    token = _access_token(_accounts(directory)[account - 1])
    if keep:
        _call("PATCH", f"{EVENTS_URL}/{event_id}", token, body={"summary": "✓ " + summary, "extendedProperties": {"private": {MEMO_MARK: "1"}}})
    else:
        _call("DELETE", f"{EVENTS_URL}/{event_id}", token)
if __name__ == "__main__":
    import sys
    from google_calendar_setup import connect
    from tasks import GEN

    if len(sys.argv) != 3 or sys.argv[1] != "connect":
        sys.exit("使い方: python3 tools/google_calendar.py connect <OAuth クライアント JSON>")
    try:
        connect(credentials_path(GEN), sys.argv[2])
    except (OSError, ValueError, KeyError, TimeoutError) as ex:
        sys.exit("接続できませんでした: " + str(ex))
