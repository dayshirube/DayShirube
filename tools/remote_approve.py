"""Register a phone by approving it on this PC, without a code (docs/screens.md "スマホ").

The PC opens a short window (with "Add device" or the Getting started phone step). A phone that reaches
this PC through DayShirube Cloud (so it is signed in to the same account) can then ask to be registered.
Both screens show the same two-digit number, and the person presses Allow on the PC. The phone keeps
checking with a one-time secret (a cookie) and receives its device key once approved.

Rules (see the design note): only relayed requests, only while the window is open (10 minutes), at most
MAX_PENDING open requests, approval only from the PC screen (/api/remote is never reachable from outside).
Nothing secret is stored: only the hash of each request's secret. The device key is made when the phone
collects it.
"""
from __future__ import annotations

import secrets
import time
from pathlib import Path

import remote

WINDOW_TTL = 600          # seconds the PC accepts requests
MAX_PENDING = 3           # open requests at a time
NAME_MAX = 40
FILE = "approve.json"
REQ_COOKIE = "bridge_pair_req"


def _file(ws: Path) -> Path:
    return remote._dir(ws) / FILE


def _live(w: dict | None) -> dict | None:
    return w if w and time.time() < w.get("expires", 0) else None


def _read_locked(ws: Path) -> dict | None:
    w = _live(remote._load(_file(ws), None))
    if w is None:
        _file(ws).unlink(missing_ok=True)
    return w


def open_window(ws: Path, device_id: str = "") -> None:
    """Start (or restart) accepting requests. device_id: the id the new device gets (Getting started)."""
    with remote._LOCK:
        remote._save(_file(ws), {"expires": time.time() + WINDOW_TTL, "device_id": device_id, "requests": []})


def close_locked(ws: Path, device_id: str = "") -> None:
    """Stop accepting requests (the caller holds remote._LOCK). With device_id, only the window opened with it."""
    w = remote._load(_file(ws), None)
    if w and (not device_id or w.get("device_id") == device_id):
        _file(ws).unlink(missing_ok=True)


def close(ws: Path, device_id: str = "") -> None:
    with remote._LOCK:
        close_locked(ws, device_id)


def is_open(ws: Path) -> bool:
    with remote._LOCK:
        return _read_locked(ws) is not None


def status(ws: Path) -> dict | None:
    """For the PC screen: the window and the requests waiting for a decision (no secrets)."""
    with remote._LOCK:
        w = _read_locked(ws)
    if not w:
        return None
    return {"expires": w["expires"],
            "requests": [{k: r[k] for k in ("id", "name", "number", "created")} for r in w["requests"] if r["state"] == "pending"]}


def request(ws: Path, name: str) -> tuple[str, int]:
    """A phone asks to be registered. Returns (secret for the phone, number to compare). ValueError when not accepted."""
    with remote._LOCK:
        w = _read_locked(ws)
        if not w:
            raise ValueError("closed")
        pending = [r for r in w["requests"] if r["state"] == "pending"]
        if len(pending) >= MAX_PENDING:
            raise ValueError("busy")
        used = {r["number"] for r in pending}
        number = secrets.choice([n for n in range(10, 100) if n not in used])
        secret = secrets.token_urlsafe(32)
        w["requests"].append({"id": secrets.token_hex(6), "hash": remote._h(secret), "number": number,
                              "name": (name or "").strip()[:NAME_MAX] or "スマホ", "created": time.time(), "state": "pending"})
        remote._save(_file(ws), w)
    return secret, number


def decide(ws: Path, req_id: str, allow: bool) -> bool:
    """Allow or deny one request (from the PC screen only). False when there is no such open request."""
    with remote._LOCK:
        w = _read_locked(ws)
        for r in (w or {}).get("requests", []):
            if r["id"] == req_id and r["state"] == "pending":
                r["state"] = "approved" if allow else "denied"
                remote._save(_file(ws), w)
                return True
    return False


def collect(ws: Path, secret: str) -> tuple[str, int | None, str | None]:
    """The phone checks its request: ("pending", number, None), ("approved", number, device key),
    ("denied", number, None) or ("gone", None, None) when the request or the window is not there."""
    if not secret:
        return "gone", None, None
    h = remote._h(secret)
    with remote._LOCK:
        w = _read_locked(ws)
        if not w:
            return "gone", None, None
        for r in w["requests"]:
            if not remote.hmac.compare_digest(r["hash"], h):
                continue
            if r["state"] == "pending":
                return "pending", r["number"], None
            if r["state"] == "denied":
                w["requests"].remove(r)
                remote._save(_file(ws), w)
                return "denied", r["number"], None
            # Approved: register now (no key is ever stored in plain) and close the window and its code.
            token = remote._add_device_locked(ws, r["name"], w.get("device_id") or None, how="approval")
            _file(ws).unlink(missing_ok=True)
            pair_file = remote._dir(ws) / "pair.json"
            pend = remote._load(pair_file, None)
            if pend and (not w.get("device_id") or pend.get("device_id") == w.get("device_id")):
                pair_file.unlink(missing_ok=True)
            return "approved", r["number"], token
    return "gone", None, None


def device_name(user_agent: str) -> str:
    ua = user_agent or ""
    for key, name in (("iPad", "iPad"), ("iPhone", "iPhone"), ("Android", "Android")):
        if key in ua:
            return name
    return "スマホ"


# ================= Pages on the phone (no script: a meta refresh checks again) =================
TEXT = {
    "ja": {
        "title": "スマホを登録", "ask": "この PC に登録を申請",
        "lead": "PC の DayShirube に登録を申請します。PC の画面で［許可］を押すと、このスマホから開けます。",
        "name": "この端末の名前", "manual": "番号で登録する",
        "wait_title": "PC で許可してください", "wait": "PC の画面に同じ数字が出ていることを確かめて、［許可］を押してください。",
        "denied": "PC で断られました。", "gone": "申請の期限が切れました。PC で［端末を追加］を開き直してください。",
        "busy": "申請が多すぎます。PC で断るか、少し待ってからもう一度お試しください。", "again": "もう一度申請する",
        "skip": "［端末を追加］を開いた後なら、{link}できます。", "skip_link": "番号なしで登録",
    },
    "en": {
        "title": "Register your phone", "ask": "Ask this computer to register",
        "lead": "Ask DayShirube on your computer to register this phone. Once you press Allow there, this phone can open it.",
        "name": "Device name", "manual": "Register with a code",
        "wait_title": "Allow it on your computer", "wait": "Check that your computer shows the same number, then press Allow.",
        "denied": "Your computer declined the request.", "gone": "The request expired. Open Add device on your computer again.",
        "busy": "Too many requests. Decline some on your computer or try again shortly.", "again": "Ask again",
        "skip": "Once Add device is open, you can {link}.", "skip_link": "register without a code",
    },
}


def _page(lang: str, title: str, body: str, refresh: str = "") -> str:
    from html import escape
    import setup_look   # the phone app's look, shared with the code registration pages
    meta = f'<meta http-equiv="refresh" content="{refresh}">' if refresh else ""
    return (setup_look.head(lang, escape(title), meta) + setup_look.HERO
            + f'<h1>{escape(title)}</h1>{body}</main></body></html>')


def skip_code(lang: str) -> str:
    """The line under the code form. The link opens /pair again, which offers the request once the PC is waiting."""
    from html import escape
    t = TEXT[lang]
    link = f'<a href="pair">{escape(t["skip_link"])}</a>'
    return f'<p class="skip">{escape(t["skip"]).replace("{link}", link)}</p>'


def request_page(lang: str, name: str, message: str = "") -> str:
    from html import escape
    t = TEXT[lang]
    err = f'<p class="err">{escape(message)}</p>' if message else ""
    return _page(lang, t["title"], f'<p>{escape(t["lead"])}</p>{err}'
                 f'<form method="post" action="pair/request"><label>{escape(t["name"])}'
                 f'<input name="name" maxlength="{NAME_MAX}" value="{escape(name)}"></label>'
                 f'<button>{escape(t["ask"])}</button></form><a class="alt" href="pair?manual=1">{escape(t["manual"])}</a>')


def wait_page(lang: str, number: int) -> str:
    t = TEXT[lang]
    return _page(lang, t["wait_title"], f'<div class="num" role="status">{number:02d}</div><p>{t["wait"]}</p>', refresh="3;url=wait")


def end_page(lang: str, state: str) -> str:
    from html import escape
    t = TEXT[lang]
    return _page(lang, t["title"], f'<p class="err">{escape(t[state])}</p><a class="btn" href="../pair">{escape(t["again"])}</a>')
