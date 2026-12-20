"""Password-protected backup file for the vault (tools/secrets_vault.py).

The vault key lives in this machine's Keychain (or DPAPI), so copying the vault file alone does not survive a
broken or replaced machine. This module seals the entries with a password chosen by the user instead.

- Key: scrypt (N=2^17, r=8, p=1, 16-byte random salt). The parameters are fixed by the format version, so a
  crafted file cannot ask for huge amounts of memory.
- Cipher: the same standard-library construction as vault_crypt.py (HMAC-SHA256 counter stream, encrypt-then-MAC).
- Nothing but the format, the creation time and the number of entries is readable without the password.
"""
from __future__ import annotations

import base64
import datetime as dt
import hashlib
import hmac
import json
import secrets

import vault_crypt

FORMAT = "dayshirube-vault-backup"
VERSION = 1
MIN_PASSWORD = 8
MAX_TEXT = 10_000_000


def _key(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**17, r=8, p=1, maxmem=2**28, dklen=32)


def _mac(key: bytes, head: dict, salt: bytes, nonce: bytes, ct: bytes) -> bytes:
    meta = json.dumps([FORMAT, VERSION, head.get("created"), head.get("count")]).encode("utf-8")
    return hmac.new(key, meta + salt + nonce + ct, hashlib.sha256).digest()


def seal(entries: dict, password: str) -> str:
    password = str(password or "")
    if len(password) < MIN_PASSWORD:
        raise ValueError("控えのパスワードは8文字以上にしてください")
    salt, nonce = secrets.token_bytes(16), secrets.token_bytes(16)
    ek, mk = vault_crypt._keys(_key(password, salt))
    pt = json.dumps(entries, ensure_ascii=False, sort_keys=True).encode("utf-8")
    ct = bytes(a ^ b for a, b in zip(pt, vault_crypt._stream(ek, nonce, len(pt))))
    head = {"created": dt.datetime.now().isoformat(timespec="minutes"), "count": len(entries)}
    b64 = vault_crypt._b64
    return json.dumps({"format": FORMAT, "v": VERSION, **head, "salt": b64(salt), "nonce": b64(nonce), "data": b64(ct),
                       "tag": b64(_mac(mk, head, salt, nonce, ct))}, indent=1) + "\n"


def open_(text: str, password: str) -> dict:
    """Inverse of seal. Raises ValueError for another kind of file, a wrong password or a damaged file."""
    text = str(text or "")
    try:
        if len(text) > MAX_TEXT:
            raise ValueError
        d = json.loads(text)
        if d["format"] != FORMAT:
            raise ValueError
        version = d["v"]
        salt, nonce, ct, tag = (base64.b64decode(d[k], validate=True) for k in ("salt", "nonce", "data", "tag"))
    except (ValueError, KeyError, TypeError):
        raise ValueError("パスワードの控えのファイルではありません") from None
    if version != VERSION:
        raise ValueError("この控えは新しい版の DayShirube で作られています。更新してから読み込んでください")
    ek, mk = vault_crypt._keys(_key(str(password or ""), salt))
    if not hmac.compare_digest(_mac(mk, d, salt, nonce, ct), tag):
        raise ValueError("控えのパスワードがちがうか、ファイルが壊れています")
    entries = json.loads(bytes(a ^ b for a, b in zip(ct, vault_crypt._stream(ek, nonce, len(ct)))).decode("utf-8"))
    return entries if isinstance(entries, dict) else {}
