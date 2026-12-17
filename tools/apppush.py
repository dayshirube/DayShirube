#!/usr/bin/env python3
"""Notifications to the DayShirube mobile app (iOS), alongside Web Push (tools/webpush.py).

The app registers its APNs device token and a 32-byte key it made itself (POST /api/push/subscribe
with "apns"). When a notification is due, this PC encrypts the title and text with that key
(ChaCha20-Poly1305, tools/chacha20poly1305.py) and asks DayShirube Cloud (/push/send, PC key) to
forward the ciphertext to Apple. Only the phone can read it. Without a Cloud link nothing is sent.
"""
from __future__ import annotations

import base64
import json
import re
import urllib.error
from pathlib import Path

import chacha20poly1305

TOKEN_RE = re.compile(r"[0-9a-f]{64,200}")
ENVS = ("production", "sandbox")
# Version of the explanation shown before notifications are turned on (mPushConsent in
# app/js/mobile/settings.js): Apple Inc. (US) receives the device token and the ciphertext.
# Raise both when the recipient or the data changes; older registrations then stop until the user agrees again.
CONSENT_VERSION = "1"
BATCH = 10   # the Cloud relay takes up to 10 messages per request


def parse_subscription(body: dict) -> dict | None:
    """The app's registration: {"apns": token, "env": "production"|"sandbox", "key": base64 of 32 bytes,
    "consent": CONSENT_VERSION}. Without the current consent nothing is registered."""
    if body.get("consent") != CONSENT_VERSION:
        return None
    token, env, key = body.get("apns"), body.get("env", "production"), body.get("key")
    if not (isinstance(token, str) and TOKEN_RE.fullmatch(token.lower())) or env not in ENVS or not isinstance(key, str):
        return None
    try:
        std = key.replace("-", "+").replace("_", "/").rstrip("=")
        raw = base64.b64decode(std + "=" * (-len(std) % 4), validate=True)
    except ValueError:
        return None
    if len(raw) != 32:
        return None
    return {"kind": "apns", "token": token.lower(), "env": env, "key": base64.b64encode(raw).decode(),
            "consent": CONSENT_VERSION}


def agreed(sub: dict) -> bool:
    """Whether this app registration carries the current consent to send through Apple."""
    return sub.get("consent") == CONSENT_VERSION


def ciphertext(sub: dict, msg: dict) -> str:
    plain = json.dumps({k: msg.get(k, "") for k in ("title", "body", "url", "tag")}, ensure_ascii=False).encode()
    return base64.urlsafe_b64encode(chacha20poly1305.seal(base64.b64decode(sub["key"]), plain)).decode()


def _cloud(ws: Path) -> dict | None:
    import cloud_link
    try:
        return cloud_link.load(ws)
    except Exception:
        return None


def send(ws: Path, subs: list[dict], msg: dict, post=None) -> tuple[int, set[str]]:
    """Sends msg to the app subscriptions. Returns (delivered count, ids of subscriptions to forget)."""
    conf = _cloud(ws)
    if not subs or not conf:
        return 0, set()
    import cloud_link
    post = post or cloud_link._post
    url = cloud_link.norm_url(conf["url"]) + "/push/send"
    # Only the two official gateways can open an AI notice from a cold app.
    # Keep the route inside the encrypted payload, never in the collapse ID.
    if msg.get("url", "").startswith(("m.html#pc-approval=", "m.html#pc-result=")):
        origin = cloud_link.norm_url(conf["url"])
        if origin in ("https://app.dayshirube.com", "https://dev.dayshirube.com"):
            msg = dict(msg, url=origin + "/" + msg["url"])
    sent, gone = 0, set()
    for i in range(0, len(subs), BATCH):
        part = subs[i:i + BATCH]
        body = {"messages": [{"token": s["token"], "env": s["env"], "data": ciphertext(s, msg), "tag": msg.get("tag", "")[:200]}
                             for s in part]}
        try:
            results = post(url, body, token=conf["token"], timeout=15).get("results") or []
        except (OSError, ValueError, urllib.error.HTTPError):
            continue
        for s, r in zip(part, results):
            if not isinstance(r, dict):
                continue
            if r.get("gone"):
                gone.add(s["id"])
            elif 200 <= int(r.get("status") or 0) < 300:
                sent += 1
    return sent, gone
