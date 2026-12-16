"""秘密の保管庫の暗号化。Mac はキーチェーン、Windows（WSL を含む）は DPAPI を使う。

- 鍵（32バイトの乱数）は、ログインのキーチェーンに「DayShirube vault」・アカウント＝鍵の ID で置く（/usr/bin/security）。
  ファイルには鍵の ID だけを書く。ファイルだけ持ち出しても（バックアップ・同期・ZIP・誤ってコミット）読めない。
- 暗号は標準ライブラリだけで組む（追加のインストールをしない）:
  HMAC-SHA256 のカウンター方式で鍵の流れを作って XOR し（暗号化）、そのあと HMAC-SHA256 で改ざんを確かめる（Encrypt-then-MAC）。
  暗号用と確かめ用の鍵は、もとの鍵から HMAC で分ける。書くたびに新しい nonce（16バイト）。
- Windows では現在の Windows ユーザーの DPAPI で中身を保護し、別形式（v2）にする。
- 暗号化に対応していない環境、または BRIDGE_VAULT_PLAIN=1 では新しい保管庫を平文で作る。
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import shutil
import subprocess
import sys
from pcsync import this_os
from windows_host import POWERSHELL

SERVICE = "DayShirube vault"
VERSION = 1
DPAPI_VERSION = 2


class Unavailable(Exception):
    """保管庫の暗号化か復号ができない"""


# ---------- Keychain (mocked in tests) ----------
def _security() -> str | None:
    if sys.platform != "darwin":
        return None
    if os.environ.get("BRIDGE_VAULT_USE_LOGIN_HOME") == "1":
        return "/usr/bin/security"
    return shutil.which("security")


def _security_env() -> dict[str, str] | None:
    # Only the Keychain subprocess needs the login user's default search list.
    # Leave the demo server, AI clients and their child processes isolated.
    if sys.platform != "darwin" or os.environ.get("BRIDGE_VAULT_USE_LOGIN_HOME") != "1":
        return None
    import pwd
    return {**os.environ, "HOME": pwd.getpwuid(os.getuid()).pw_dir}


def keychain_get(key_id: str) -> bytes | None:
    exe = _security()
    if not exe:
        return None
    p = subprocess.run([exe, "find-generic-password", "-s", SERVICE, "-a", key_id, "-w"],
                       env=_security_env(), capture_output=True, text=True, timeout=20)
    if p.returncode != 0:
        return None
    try:
        k = bytes.fromhex(p.stdout.strip())
    except ValueError:
        return None
    return k if len(k) == 32 else None


def keychain_set(key_id: str, key: bytes) -> None:
    exe = _security()
    if not exe:
        raise Unavailable("キーチェーンがありません")
    # Pass the key via stdin so it never appears in the process list.
    p = subprocess.run([exe, "-i"], input=f'add-generic-password -s "{SERVICE}" -a {key_id} -w {key.hex()} -U\n',
                       env=_security_env(), capture_output=True, text=True, timeout=20)
    if p.returncode != 0 or keychain_get(key_id) != key:
        raise Unavailable(f"キーチェーンに鍵を保存できませんでした: {(p.stderr or p.stdout).strip()[:200]}")


def enabled() -> bool:
    """新しく書くときに暗号化するか"""
    return os.environ.get("BRIDGE_VAULT_PLAIN") != "1" and (uses_dpapi() or bool(_security()))


def uses_dpapi() -> bool:
    return this_os() in {"windows", "wsl"}


def _dpapi(method: str, data: bytes) -> bytes:
    if not uses_dpapi():
        raise Unavailable("この保管庫は元の Windows ユーザーで開いてください")
    exe = POWERSHELL if os.path.isfile(POWERSHELL) else shutil.which("powershell.exe")
    if not exe:
        raise Unavailable("保管庫の暗号化に Windows PowerShell が必要です")
    script = f"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$data = [Convert]::FromBase64String([Console]::In.ReadToEnd())
$result = [Security.Cryptography.ProtectedData]::{method}(
    $data, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($result))
"""
    # 平文も暗号文も標準入力で渡す。コマンドラインやエラーに値を出さない。
    try:
        result = subprocess.run([exe, "-NoProfile", "-NonInteractive", "-EncodedCommand",
                                 _b64(script.encode("utf-16-le"))],
                                input=base64.b64encode(data), capture_output=True, timeout=20, check=True)
        return base64.b64decode(result.stdout, validate=True)
    except (OSError, ValueError, subprocess.SubprocessError):
        raise Unavailable("Windows の保管庫を処理できませんでした。元の Windows ユーザーで PowerShell を使えるか確認してください") from None


# ---------- 暗号 ----------
def _stream(ek: bytes, nonce: bytes, n: int) -> bytes:
    out, i = bytearray(), 0
    while len(out) < n:
        out += hmac.new(ek, nonce + i.to_bytes(8, "big"), hashlib.sha256).digest()
        i += 1
    return bytes(out[:n])


def _keys(key: bytes) -> tuple[bytes, bytes]:
    return hmac.new(key, b"dayshirube-vault-enc", hashlib.sha256).digest(), hmac.new(key, b"dayshirube-vault-mac", hashlib.sha256).digest()


def _b64(b: bytes) -> str:
    return base64.b64encode(b).decode("ascii")


def seal(obj: dict, previous: dict | None = None) -> dict:
    """保管庫を暗号化する。既存の保管庫は同じ方式で保存する。"""
    pt = json.dumps(obj, ensure_ascii=False, sort_keys=True).encode("utf-8")
    if (previous or {}).get("v") == DPAPI_VERSION or (previous is None and uses_dpapi()):
        return {"v": DPAPI_VERSION, "data": _b64(_dpapi("Protect", pt))}
    key_id = (previous or {}).get("key")
    key = keychain_get(key_id) if key_id else None
    if key is None:
        key_id, key = secrets.token_hex(8), secrets.token_bytes(32)
        keychain_set(key_id, key)
    ek, mk = _keys(key)
    nonce = secrets.token_bytes(16)
    ct = bytes(a ^ b for a, b in zip(pt, _stream(ek, nonce, len(pt))))
    tag = hmac.new(mk, b"v1" + nonce + ct, hashlib.sha256).digest()
    return {"v": VERSION, "key": key_id, "nonce": _b64(nonce), "data": _b64(ct), "tag": _b64(tag)}


def open_(enc: dict) -> dict:
    """seal の逆。鍵が無い・改ざんされていれば Unavailable"""
    if isinstance(enc, dict) and enc.get("v") == DPAPI_VERSION:
        try:
            raw = _dpapi("Unprotect", base64.b64decode(enc["data"], validate=True))
            obj = json.loads(raw.decode("utf-8"))
        except (KeyError, TypeError, ValueError):
            raise Unavailable("保管庫のファイルが壊れています") from None
        if not isinstance(obj, dict):
            raise Unavailable("保管庫のファイルが壊れています")
        return obj
    if not isinstance(enc, dict) or enc.get("v") != VERSION:
        raise Unavailable("保管庫の暗号の形式が分かりません")
    key = keychain_get(str(enc.get("key") or ""))
    if key is None:
        raise Unavailable("保管庫の鍵がこの Mac のキーチェーンにありません（キーチェーンが閉じている・別の Mac から写したなど）")
    ek, mk = _keys(key)
    try:
        nonce, ct, tag = (base64.b64decode(enc[k]) for k in ("nonce", "data", "tag"))
    except Exception as ex:
        raise Unavailable(f"保管庫のファイルが壊れています: {ex}")
    if not hmac.compare_digest(hmac.new(mk, b"v1" + nonce + ct, hashlib.sha256).digest(), tag):
        raise Unavailable("保管庫のファイルが壊れているか、鍵が合いません")
    pt = bytes(a ^ b for a, b in zip(ct, _stream(ek, nonce, len(ct))))
    return json.loads(pt.decode("utf-8"))
