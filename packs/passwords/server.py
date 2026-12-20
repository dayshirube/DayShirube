"""Password ledger storage. The screen encrypts and decrypts (box.js); this side only keeps the sealed box.

data/passwords.private.yaml holds the box as JSON (which is also YAML). It stays out of Git (*.private.yaml) and away
from the AI (rules/harness.yaml). The passphrase and the entries never reach this process.
"""
from __future__ import annotations

import base64
import json
import os

_PW_FORMAT = "dayshirube-passwords"
_PW_MAX = 8_000_000


def _pw_path():
    return ROOT / "data" / "passwords.private.yaml"


def _pw_b64(value, length=None):
    raw = base64.b64decode(value, validate=True) if isinstance(value, str) else None
    if raw is None or (length is not None and len(raw) != length):
        raise ValueError
    return value


def _pw_box(box):
    """Keep only the known fields, so a mistake on the screen cannot store anything readable."""
    try:
        if box["format"] != _PW_FORMAT or box["v"] != 1 or not 600_000 <= box["kdf"]["iterations"] <= 5_000_000:
            raise ValueError
        if box["kdf"]["name"] != "PBKDF2-SHA256" or type(box["rev"]) is not int or box["rev"] < 1:
            raise ValueError
        return {"format": _PW_FORMAT, "v": 1, "id": _pw_b64(box["id"], 16), "rev": box["rev"],
                "kdf": {"name": "PBKDF2-SHA256", "iterations": int(box["kdf"]["iterations"]), "salt": _pw_b64(box["kdf"]["salt"], 16)},
                "key": {"iv": _pw_b64(box["key"]["iv"], 12), "ct": _pw_b64(box["key"]["ct"], 48)},
                "data": {"iv": _pw_b64(box["data"]["iv"], 12), "ct": _pw_b64(box["data"]["ct"])}}
    except (KeyError, TypeError, ValueError):
        raise ValueError("パスワードの保管庫の形式が正しくありません") from None


def passwords_get(query=None):
    try:
        text = _pw_path().read_text(encoding="utf-8")
    except FileNotFoundError:
        return {"box": None}
    try:
        return {"box": _pw_box(json.loads(text))}
    except ValueError:   # never treat a damaged box as "no box yet": the screen would offer to make a new one over it
        raise ValueError("パスワードの保管庫のファイルが壊れています") from None


def passwords_save(req):
    box = _pw_box(req.get("box"))
    current = passwords_get()["box"]
    if req.get("expected") != (current or {}).get("rev", 0) or (current and current["id"] != box["id"]):
        raise ValueError("ほかの画面で変更されています。開き直してください")
    if box["rev"] != (current or {}).get("rev", 0) + 1:
        raise ValueError("パスワードの保管庫の形式が正しくありません")
    text = json.dumps(box, indent=1) + "\n"
    if len(text) > _PW_MAX:
        raise ValueError("保管庫が大きすぎます")
    path = _pw_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name("passwords.tmp.private.yaml")   # matches *.private.yaml, so it stays out of Git too
    tmp.unlink(missing_ok=True)
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)
    return {"rev": box["rev"]}


pack_register("passwords", get={"/api/passwords": passwords_get}, post={"/api/passwords": passwords_save})
