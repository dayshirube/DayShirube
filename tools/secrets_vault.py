"""秘密の保管庫: トークン・パスワード・接続文字列などを、メモの本文から切り離して保存する。

- 値はワークスペースの data/secrets.private.yaml（Git に入れない・Claude Code には読ませない。権限 600）に置く。
  Mac のキーチェーンまたは Windows の DPAPI で暗号化する（vault_crypt.py。平文は次に読んだときに暗号化へ移す）。
- メモの本文には参照 `🔒name` または `🔒『日本語の名前』` だけを書く。AI が読むのはこの参照だけ。
- 画面（メモ帳）は、参照を ●●●● で出し、「表示」「コピー」で値を取りにくる（/api/secrets）。
- メモの保存のときに、本文に生の秘密（ghp_…・AKIA…・AccountKey=…・password: … など）が混ざっていたら、
  自動で保管庫へ移して参照に置き換える（mask_text）。見分け方の正規表現（secret_patterns.py の PATTERNS）は画面の貼り付けの検出にも渡す。

- 鍵（任意）: パスワードを決めると、画面から値を取り出す・消す前にパスワードを聞く（lock_*）。
  一度開けたら決めた分数だけ開いたまま（serve の中だけ覚える。serve が起動し直すと閉じる）。
  守るのは画面からの取り出し。ファイルの持ち出しは OS の暗号化で守る。中継・Codex など裏の処理は鍵が閉じていても値を使える。

tasks.py serve の /api/secrets と、メモの保存（parts/14_memo_minutes.py の memo_action）から呼ぶ。
"""
from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import os
import re
import secrets as _rand
import sys
import time
from contextlib import contextmanager
from pathlib import Path

import yaml

from secret_patterns import NAME_RE, PATTERNS, REF_RE, STRIPE_VALUE, find_raw

FILE_NAME = "secrets.private.yaml"


def _file(data: Path) -> Path:
    return data / FILE_NAME


def _read(data: Path) -> dict:
    f = _file(data)
    return (yaml.safe_load(f.read_text(encoding="utf-8")) or {}) if f.exists() else {}


@contextmanager
def _write_lock(data: Path):
    path = data.parent / ".bridge" / "secrets-vault.lock"
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a+b") as guard:
        if os.name == "nt":
            import msvcrt
            if not guard.tell():
                guard.write(b"0")
                guard.flush()
            guard.seek(0)
            msvcrt.locking(guard.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(guard, fcntl.LOCK_EX)
        yield


def _entries(d: dict) -> dict:
    import vault_crypt
    raw = vault_crypt.open_(d["enc"]) if "enc" in d else d.get("secrets") or {}
    return {str(k): (v if isinstance(v, dict) else {"value": str(v)}) for k, v in raw.items()}


def _migrate(data: Path, d: dict, s: dict) -> None:
    import vault_crypt
    if "enc" not in d and s and vault_crypt.enabled():
        try:
            _save(data, s)
        except vault_crypt.Unavailable as ex:
            print(f"[保管庫] 暗号化できなかったので平文のまま: {ex}", file=sys.stderr)


def load(data: Path) -> dict:
    """{名前: {value, note, expires, created, updated}}。復号できなければ vault_crypt.Unavailable"""
    import vault_crypt
    d = _read(data)
    if "enc" in d or not d.get("secrets") or not vault_crypt.enabled():
        return _entries(d)
    with _write_lock(data):
        d = _read(data)
        s = _entries(d)
        _migrate(data, d, s)
    return s


def _save(data: Path, s: dict, lock: dict | None | bool = False) -> None:
    """lock: False なら今の鍵のまま、None なら鍵を外す、dict なら置き換える"""
    import vault_crypt
    cur = _read(data)
    if lock is False:
        lock = cur.get("lock") or None
    body_d: dict = {"secrets": s}
    if "enc" in cur or vault_crypt.enabled():
        try:
            body_d = {"enc": vault_crypt.seal(s, cur.get("enc"))}
        except vault_crypt.Unavailable:
            if "enc" in cur or vault_crypt.uses_dpapi():
                raise
            print("[保管庫] キーチェーンに鍵を置けないので平文で保存します", file=sys.stderr)
    f = _file(data)
    f.parent.mkdir(parents=True, exist_ok=True)
    head = ("# 秘密の保管庫（トークン・パスワードなど）。画面のメモ帳で追加・編集する（手で編集しない）。\n"
            "# Claude には読ませない・Git に入れない（.gitignore と .claude/settings.json で除外）。メモには `🔒名前` だけが残る。\n"
            + ("# enc: は OS の鍵で暗号化した中身。\n" if "enc" in body_d else ""))
    body = yaml.safe_dump({**body_d, **({"lock": lock} if lock else {})}, allow_unicode=True, sort_keys=True, default_flow_style=False, width=10**6)
    tmp = f.with_suffix(".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as w:
        w.write(head + body)
    os.replace(tmp, f)
    os.chmod(f, 0o600)


def _now() -> str:
    return dt.datetime.now().isoformat(timespec="minutes")


def _check_name(name: str) -> str:
    name = str(name or "").strip().lstrip("🔒")
    if not NAME_RE.fullmatch(name):
        raise ValueError("名前には日本語・英数字を使えます。区切りにはハイフンかピリオドを使ってください。")
    return name


def _reference(name: str) -> str:
    return f"🔒{name}" if name.isascii() else f"🔒『{name}』"


def refs(text: str) -> list[str]:
    """本文の中の参照（`🔒名前`）の名前。出てきた順・重複なし"""
    return list(dict.fromkeys(m[1] or m[2] for m in REF_RE.finditer(text or "")))


def listing(data: Path, memo_dir: Path | None = None) -> list[dict]:
    """値を除いた一覧（名前・メモ・日時・使っているメモ）"""
    used: dict[str, list[str]] = {}
    if memo_dir and memo_dir.exists():
        for f in memo_dir.glob("*.md"):
            try:
                for n in refs(f.read_text(encoding="utf-8")):
                    used.setdefault(n, []).append(f.stem)
            except OSError:
                pass
    return [{"name": k, "note": v.get("note") or "", "created": str(v.get("created") or ""), "updated": str(v.get("updated") or ""),
             "expires": str(v.get("expires") or ""), "envs": _places(v), "length": len(str(v.get("value") or "")), "memos": sorted(used.get(k, []), reverse=True)}
            for k, v in sorted(load(data).items())]


def _places(entry: dict | None, new: dict | None = None) -> list[dict]:
    """The .env settings that got this value ({file, key}), with `new` added once. A new value is written there too."""
    rows = [{"file": str(x.get("file") or ""), "key": str(x.get("key") or "")} for x in (entry or {}).get("envs") or [] if isinstance(x, dict)]
    return rows + [new] if new and new not in rows else rows


def _expires(value) -> str:
    """The day a token stops working (YYYY-MM-DD), or "" when it has none. The calendar shows it."""
    text = str(value or "").strip()
    try:
        return dt.date.fromisoformat(text).isoformat() if text else ""
    except ValueError:
        raise ValueError("有効期限は YYYY-MM-DD の日付で入れてください") from None


def _unique(s: dict, base: str) -> str:
    name, n = base, 2
    while name in s:
        name, n = f"{base}-{n}", n + 1
    return name


# ---------- 鍵（パスワード） ----------
class Locked(Exception):
    """鍵がかかっている（画面はパスワードを聞いてから、もう一度呼ぶ）"""


MINUTES = (1, 5, 15, 60)          # 開いたままにする分数の選択肢
_OPEN = {"until": 0.0}            # serve の中だけ覚える（起動し直すと閉じる）
_FAILS = {"n": 0, "at": 0.0}


def _hash(pw: str, salt: str) -> str:
    return hashlib.scrypt(pw.encode("utf-8"), salt=bytes.fromhex(salt), n=2**14, r=8, p=1, dklen=32).hex()


def _lock(data: Path) -> dict | None:
    lk = _read(data).get("lock")
    return lk if isinstance(lk, dict) and lk.get("hash") and lk.get("salt") else None


def lock_state(data: Path) -> dict:
    lk = _lock(data)
    if not lk:
        return {"on": False}
    left = max(0, int(_OPEN["until"] - time.time()))
    return {"on": True, "minutes": int(lk.get("minutes") or 5), "open_for": left}


def _check_pw(lk: dict, pw: str) -> None:
    wait = min(30, 2 ** max(0, _FAILS["n"] - 3)) if _FAILS["n"] >= 3 else 0   # 3回まちがえたら、待つ時間を倍にしていく
    if wait and time.time() - _FAILS["at"] < wait:
        raise ValueError(f"続けてまちがえたので、{wait}秒待ってから入れてください")
    if not hmac.compare_digest(_hash(str(pw or ""), lk["salt"]), lk["hash"]):
        _FAILS.update(n=_FAILS["n"] + 1, at=time.time())
        raise ValueError("パスワードがちがいます")
    _FAILS.update(n=0, at=0.0)


def _need_open(data: Path) -> None:
    if _lock(data) and time.time() >= _OPEN["until"]:
        raise Locked("保管庫に鍵がかかっています")


def _lock_action(data: Path, act: str, req: dict) -> dict:
    lk = _lock(data)
    if act == "unlock":
        if not lk:
            return lock_state(data)
        _check_pw(lk, req.get("password"))
        _OPEN["until"] = time.time() + 60 * int(lk.get("minutes") or 5)
    elif act == "lock":
        _OPEN["until"] = 0.0
    elif act == "lock-set":   # 鍵を付ける・パスワードや分数を変える（今の鍵があれば今のパスワードが要る）
        if lk:
            _check_pw(lk, req.get("current"))
        pw = req.get("password")
        minutes = int(req.get("minutes") or (lk or {}).get("minutes") or 5)
        if minutes not in MINUTES:
            raise ValueError(f"開いたままにする分数は {', '.join(map(str, MINUTES))} のどれか")
        if pw is None and lk:
            new = {**lk, "minutes": minutes}
        else:
            if len(str(pw or "")) < 4:
                raise ValueError("パスワードは4文字以上にしてください")
            salt = _rand.token_hex(16)
            new = {"hash": _hash(str(pw), salt), "salt": salt, "minutes": minutes, "updated": _now()}
        _save(data, _entries(_read(data)), new)
        _OPEN["until"] = time.time() + 60 * minutes
    elif act == "lock-off":
        if lk:
            _check_pw(lk, req.get("current"))
            _save(data, _entries(_read(data)), None)
        _OPEN["until"] = 0.0
    return lock_state(data)


def action(data: Path, req: dict, memo_dir: Path | None = None, *, env_roots=()) -> dict:
    """画面から: set（追加・上書き。rename で名前を変える＝メモの参照も書き換える）/ get（値を返す）/ delete
    / env（保存済みの値を .env へ書く）。set に env: {file, key, replace} を付けると、保存と同時に書く（secret_env.py）
    set で値が変わると、前に書いた .env（envs）も新しい値にする（sync: false で止める。結果は synced）
    と鍵の unlock / lock / lock-set / lock-off。鍵があって閉じているとき、get・delete・値の上書きは Locked"""
    with _write_lock(data):
        return _action(data, req, memo_dir, env_roots)


def _action(data: Path, req: dict, memo_dir: Path | None, env_roots=()) -> dict:
    act = req.get("action")
    if act in ("unlock", "lock", "lock-set", "lock-off"):
        return {"lock": _lock_action(data, act, req)}
    d = _read(data)
    s = _entries(d)
    if act in ("get", "delete", "env"):
        _need_open(data)
    if act == "get":
        name = _check_name(req.get("name"))
        if name not in s:
            raise ValueError(f"保管庫に「{name}」がありません")
        _migrate(data, d, s)
        return {"name": name, "value": str(s[name].get("value") or "")}
    into = req.get("env") if act in ("set", "env") else None
    if into is not None:
        import secret_env
        file, key = secret_env.place(into if isinstance(into, dict) else {}, env_roots)
    if act == "env":
        name = _check_name(req.get("name"))
        if into is None or name not in s:
            raise ValueError(f"保管庫に「{name}」がありません")
        value = str(s[name].get("value") or "")
        secret_env.check(file, key, value, replace=into.get("replace") is True)
        secret_env.write(file, key, value)
        s[name]["envs"] = _places(s[name], {"file": str(file), "key": key})
        _save(data, s)
        return {"name": name, "env": {"file": str(file), "key": key}}
    if act == "delete":
        name = _check_name(req.get("name"))
        s.pop(name, None)
        _save(data, s)
        return {"deleted": name}
    if act != "set":
        raise ValueError("action は set / get / delete / env")
    name = _check_name(req.get("name"))
    old = _check_name(req.get("rename")) if req.get("rename") else None
    value = req.get("value")
    if old and old != name and name in s:
        raise ValueError(f"「{name}」はもうあります")
    if value is not None and (name in s or old):   # 今の値を置き換えるときも、鍵を開けてから
        _need_open(data)
    cur = s.pop(old, None) if old else s.get(name)
    if value is None:
        if not cur:
            raise ValueError("値が空です")
        value = cur.get("value")
    value = str(value)
    if not value.strip() or len(value) > 20_000:
        raise ValueError("値が空か、長すぎます（2万文字まで）")
    if into is not None:   # refuse before the vault changes
        secret_env.check(file, key, value, replace=into.get("replace") is True)
    expires = _expires(req["expires"] if "expires" in req else (cur or {}).get("expires"))
    target = {"file": str(file), "key": key} if into is not None else None
    envs, before = _places(cur, target), str((cur or {}).get("value") or "")
    s[name] = {"value": value, **({"expires": expires} if expires else {}), **({"envs": envs} if envs else {}), "note": str(req.get("note") if "note" in req else (cur or {}).get("note") or "")[:200],
               "created": (cur or {}).get("created") or _now(), "updated": _now()}
    _save(data, s)
    changed = []
    if old and old != name and memo_dir and memo_dir.exists():
        for f in memo_dir.glob("*.md"):
            t = f.read_text(encoding="utf-8")
            t2 = REF_RE.sub(lambda m: _reference(name) if (m[1] or m[2]) == old else m[0], t)
            if t2 != t:
                f.write_text(t2, encoding="utf-8")
                changed.append(f.stem)
    answer = {"name": name, "renamed_in": changed}
    if into is not None:
        secret_env.write(file, key, value)
        answer["env"] = target
    others = [x for x in envs if x != target]
    if others and value != before and req.get("sync") is not False:
        import secret_env
        kept, answer["synced"] = secret_env.renew(others, before, value, env_roots)
        if len(kept) < len(others):
            s[name]["envs"] = [x for x in envs if x == target or x in kept]
            _save(data, s)
    return answer


# Values the user chose to send as they are. Only digests are kept, in this process, and only `redact(..., sent=True)`
# on the way to the chosen AI looks at them: records, titles and other AIs still get [REDACTED].
ALLOW_SECONDS = 60 * 60   # a message can wait in the queue until the reply before it ends
NEVER_SENT = {"stripe-key", "api-key", "private-key"}
_ALLOWED: dict[str, float] = {}


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8", "surrogatepass")).hexdigest()


def allow(text: str) -> None:
    now = time.monotonic()
    for key in [k for k, until in list(_ALLOWED.items()) if until < now]:
        _ALLOWED.pop(key, None)
    for hit in find_raw(text):
        if hit["kind"] not in NEVER_SENT:
            _ALLOWED[_digest(text[hit["start"]:hit["end"]])] = now + ALLOW_SECONDS


def redact(text: str, *, sent: bool = False) -> str:
    """Redact transient text without opening the vault or retaining a copy."""
    if not text:
        return text
    parts, pos = [], 0
    for hit in find_raw(text):
        if sent and _ALLOWED.get(_digest(text[hit["start"]:hit["end"]]), 0) > time.monotonic():
            continue
        parts.extend((text[pos:hit["start"]], "[REDACTED]"))
        pos = hit["end"]
    return "".join(parts) + text[pos:] if parts else text


def redact_record(value):
    """Keep structured logs valid, including nested tool records."""
    if isinstance(value, str):
        return redact(value)
    if isinstance(value, dict):
        return {k: redact_record(v) for k, v in value.items()}
    if isinstance(value, list):
        return [redact_record(v) for v in value]
    return value


def agent_env(env=None) -> dict[str, str]:
    """Keep payment credentials out of agent subprocesses, including aliases."""
    source = os.environ if env is None else env
    return {k: v for k, v in source.items()
            if not ("STRIPE" in k.upper() and any(word in k.upper() for word in ("KEY", "SECRET", "TOKEN", "PASSWORD")))
            and not STRIPE_VALUE.search(v)}


def mask_text(data: Path, text: str, hint: str = "") -> tuple[str, list[str]]:
    """本文の生の秘密を保管庫へ移し、🔒名前 に置き換える（`値` ならコードのまま中身だけ）。同じ値はもとの名前を使い回す。(新しい本文, 移した名前)"""
    hits = find_raw(text)
    if not hits:
        return text, []
    with _write_lock(data):
        return _mask_hits(data, text, hint, hits)


def _mask_hits(data: Path, text: str, hint: str, hits: list[dict]) -> tuple[str, list[str]]:
    d = _read(data)
    s = _entries(d)
    by_val = {str(v.get("value")): k for k, v in s.items()}
    out, moved, pos = [], [], 0
    for h in hits:
        val = text[h["start"]:h["end"]]
        a, b = h["start"], h["end"]
        name = by_val.get(val)
        if not name:
            name = _unique(s, h["kind"])
            s[name] = {"value": val, "note": f"自動で移した（{hint}）" if hint else "自動で移した", "created": _now(), "updated": _now()}
            by_val[val] = name
            moved.append(name)
        out += [text[pos:a], _reference(name)]
        pos = b
    out.append(text[pos:])
    if moved:
        _save(data, s)
    else:
        _migrate(data, d, s)
    return "".join(out), moved


def write_patterns() -> None:
    """Give the screens the same patterns."""
    import json
    rows = [[kind, pattern.replace("(?P<", "(?<"), "gi" if ci else "g"] for kind, pattern, ci in PATTERNS]
    body = ",\n".join("  " + json.dumps(row, ensure_ascii=False) for row in rows)
    (Path(__file__).resolve().parents[1] / "app/js/core/secret-patterns.js").write_text(
        "/* Written by `python3 tools/secrets_vault.py patterns` from PATTERNS in tools/secret_patterns.py. Do not edit. */\n\"use strict\";\n\n"
        f"const SECRET_PATTERNS = [\n{body},\n].map(([kind, source, flags]) => [kind, new RegExp(source, flags)]);\n"
        f"const SECRET_NEVER_SENT = {json.dumps(sorted(NEVER_SENT))};\n", encoding="utf-8")


if __name__ == "__main__" and sys.argv[1:] == ["patterns"]:
    write_patterns()
