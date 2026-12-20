"""秘密の保管庫: トークン・パスワード・接続文字列などを、メモの本文から切り離して保存する。

- 値はワークスペースの data/secrets.private.yaml（Git に入れない・Claude Code には読ませない。権限 600）に置く。
  Mac のキーチェーンまたは Windows の DPAPI で暗号化する（vault_crypt.py。平文は次に読んだときに暗号化へ移す）。
- メモの本文には参照 `🔒name` または `🔒『日本語の名前』` だけを書く。AI が読むのはこの参照だけ。
- 画面（メモ帳）は、参照を ●●●● で出し、「表示」「コピー」で値を取りにくる（/api/secrets）。
- メモの保存のときに、本文に生の秘密（ghp_…・AKIA…・AccountKey=…・password: … など）が混ざっていたら、
  自動で保管庫へ移して参照に置き換える（mask_text）。見分け方の正規表現は画面の貼り付けの検出にも渡す（PATTERNS）。

- 鍵（任意）: パスワードを決めると、画面から値を取り出す・消す前にパスワードを聞く（lock_*）。
  一度開けたら決めた分数だけ開いたまま（serve の中だけ覚える。serve が起動し直すと閉じる）。
  守るのは画面からの取り出し。ファイルの持ち出しは OS の暗号化で守る。中継・Codex など裏の処理は鍵が閉じていても値を使える。

- The password ledger (packs/passwords) shows the same entries with a title, user ID, login page and category.
  Those fields are sealed with the value, so they stay out of Git and away from the AI too. Backup file: vault_backup.py.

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

FILE_NAME = "secrets.private.yaml"
ASCII_NAME = r"[A-Za-z0-9](?:[.-]?[A-Za-z0-9]){0,59}"
NAME_CHAR = r"[A-Za-z0-9ぁ-ゖ゙-ゟァ-ヺー-ヿ々〇㐀-鿿豈-﫿０-９Ａ-Ｚａ-ｚ𠀀-𲎯]"
NAME = rf"{NAME_CHAR}(?:[.-]?{NAME_CHAR}){{0,59}}"
NAME_RE = re.compile(NAME)
# Delimit Unicode names so adjacent prose cannot change a legacy ASCII reference.
REF_RE = re.compile(rf"🔒(?:『({NAME})』|({ASCII_NAME})(?![A-Za-z0-9]|[.-][A-Za-z0-9]))")

# 生の秘密の見分け方: [種類（名前の候補）, 正規表現, 大文字小文字を区別しない]。値は名前付きグループ v（無ければ全体）。
# JS でも使う（画面が (?P< を (?< に直す）ので、両方で通る書き方だけにする
# Keep this expression compatible with the memo editor's JavaScript detector.
# No word boundary: a Japanese label can immediately precede the key.
_STRIPE = r"(?P<v>(?:[rs]k_(?:live|test)_|whsec_)[a-zA-Z0-9_-]{12,})"
_STRIPE_VALUE = re.compile(_STRIPE)
PATTERNS: list[tuple[str, str, bool]] = [
    ("stripe-key", _STRIPE, False),
    ("private-key", r"(?P<v>-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----)", False),
    ("github-token", r"(?P<v>\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}))", False),
    ("aws-access-key", r"(?P<v>\b(?:AKIA|ASIA)[A-Z0-9]{16}\b)", False),
    ("slack-token", r"(?P<v>\bxox[abposr]-[A-Za-z0-9-]{10,})", False),
    ("api-key", r"(?<![A-Za-z0-9_])(?P<v>sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,})", False),
    ("google-api-key", r"(?P<v>\bAIza[0-9A-Za-z_-]{35})", False),
    ("atlassian-token", r"(?P<v>\bATATT[A-Za-z0-9_=-]{40,})", False),
    ("jwt", r"(?P<v>\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})", False),
    ("azure-key", r"(?:AccountKey|SharedAccessKey|Password|Pwd)=(?P<v>[^;\s`]{8,})", True),
    ("sas-token", r"[?&]sig=(?P<v>[A-Za-z0-9%+/=]{20,})", False),
    ("bearer-token", r"\bBearer\s+(?P<v>[A-Za-z0-9._~+/=-]{20,})", False),
    ("password", r"(?:password|passwd|pwd|パスワード|パスワ－ド)\s*[:：=]\s*`?(?P<v>[^\s`]{4,})", True),
    ("token", r"\b(?:token|secret|api[_-]?key|client[_-]?secret|access[_-]?key)\s*[:：=]\s*`?(?P<v>[^\s`'\"]{12,})", True),
]
_COMPILED = [(k, re.compile(p, re.I if ci else 0)) for k, p, ci in PATTERNS]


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
    """{名前: {value, note, created, updated, changed?, title?, user?, url?, category?}}。復号できなければ vault_crypt.Unavailable"""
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
             **{f: str(v.get(f) or "") for f in LEDGER}, "changed": str(v.get("changed") or v.get("updated") or ""), "internal": is_internal(k),
             "length": len(str(v.get("value") or "")), "memos": sorted(used.get(k, []), reverse=True)}
            for k, v in sorted(load(data).items())]


# ---------- Ledger fields (title, user ID, login page, category) ----------
LEDGER = {"title": 80, "user": 200, "url": 500, "category": 20}   # field: maximum length
CATEGORIES = ("", "work", "private", "dev")
_INTERNAL = re.compile(r"dayshirube-cloud|slack-bot|support-guest-.+")   # cloud_link.py, slack_link.py, support_chat.py


def is_internal(name: str) -> bool:
    """Connections the app stores for itself. They belong to this machine, so the ledger and backups skip them."""
    return bool(_INTERNAL.fullmatch(name))


def _ledger(req: dict, cur: dict | None) -> dict:
    """Ledger fields to store. Fields missing from the request keep their value (the memo screen does not send them)."""
    out = {}
    for field, limit in LEDGER.items():
        v = str((req if field in req else cur or {}).get(field) or "").strip()
        if len(v) > limit:
            raise ValueError("入力が長すぎます")
        if field == "url" and v:
            if not re.match(r"[A-Za-z][A-Za-z0-9+.-]*://", v):
                v = "https://" + v
            if not re.fullmatch(r"https?://[^\s/]\S*", v, re.I):
                raise ValueError("ログインページには http か https の URL を入れてください")
        if field == "category" and v not in CATEGORIES:
            raise ValueError("分類が不明です")
        if v:
            out[field] = v
    return out


def _name_from(s: dict, title: str) -> str:
    """Reference name made from a free-form title ("My Bank (joint)" -> "My-Bank-joint")"""
    name = re.sub(rf"(?:(?!{NAME_CHAR}).)+", "-", title, flags=re.S)[:50].strip("-")
    return _unique(s, name or "password")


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


def action(data: Path, req: dict, memo_dir: Path | None = None) -> dict:
    """画面から: set（追加・上書き。rename で名前を変える＝メモの参照も書き換える）/ get（値を返す）/ delete
    と鍵の unlock / lock / lock-set / lock-off。鍵があって閉じているとき、get・delete・値の上書きは Locked"""
    with _write_lock(data):
        return _action(data, req, memo_dir)


def _action(data: Path, req: dict, memo_dir: Path | None) -> dict:
    act = req.get("action")
    if act in ("unlock", "lock", "lock-set", "lock-off"):
        return {"lock": _lock_action(data, act, req)}
    d = _read(data)
    s = _entries(d)
    if act in ("get", "delete"):
        _need_open(data)
    if act == "get":
        name = _check_name(req.get("name"))
        if name not in s:
            raise ValueError(f"保管庫に「{name}」がありません")
        _migrate(data, d, s)
        return {"name": name, "value": str(s[name].get("value") or "")}
    if act == "delete":
        name = _check_name(req.get("name"))
        s.pop(name, None)
        _save(data, s)
        return {"deleted": name}
    if act in ("export", "import-check", "import"):
        _need_open(data)
        return _backup_action(data, s, req)
    if act != "set":
        raise ValueError("action は set / get / delete")
    name = _check_name(req.get("name")) if req.get("name") else _name_from(s, str(req.get("title") or ""))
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
    same = cur is not None and str(cur.get("value") or "") == value
    s[name] = {"value": value, "note": str(req.get("note") if "note" in req else (cur or {}).get("note") or "")[:200], **_ledger(req, cur),
               "created": (cur or {}).get("created") or _now(), "updated": _now(),
               "changed": (cur.get("changed") or cur.get("updated") or _now()) if same else _now()}   # when the value itself changed
    _save(data, s)
    changed = []
    if old and old != name and memo_dir and memo_dir.exists():
        for f in memo_dir.glob("*.md"):
            t = f.read_text(encoding="utf-8")
            t2 = REF_RE.sub(lambda m: _reference(name) if (m[1] or m[2]) == old else m[0], t)
            if t2 != t:
                f.write_text(t2, encoding="utf-8")
                changed.append(f.stem)
    return {"name": name, "renamed_in": changed}


def _backup_action(data: Path, s: dict, req: dict) -> dict:
    """export: seal every entry with a password / import-check: compare a backup with the vault / import: merge it"""
    import vault_backup
    if req["action"] == "export":
        own = {k: v for k, v in s.items() if not is_internal(k)}
        if not own:
            raise ValueError("控えに入れるものがまだありません")
        return {"file": f"dayshirube-passwords-{dt.date.today().isoformat()}.dsvault", "data": vault_backup.seal(own, req.get("password")), "count": len(own)}
    new, differ, same = {}, {}, 0
    for k, v in vault_backup.open_(req.get("data"), req.get("password")).items():
        name = _check_name(k)
        if is_internal(name) or not isinstance(v, dict) or not str(v.get("value") or "").strip():
            continue
        entry = {"value": str(v["value"]), "note": str(v.get("note") or "")[:200], **_ledger(v, None),
                 **{d: str(v.get(d) or _now()) for d in ("created", "updated", "changed")}}
        cur = s.get(name)
        if cur is None:
            new[name] = entry
        elif any(str(cur.get(f) or "") != str(entry.get(f) or "") for f in ("value", "note", *LEDGER)):
            differ[name] = entry
        else:
            same += 1
    result = {"new": len(new), "same": same, "differ": [str(s[k].get("title") or k) for k in differ]}
    if req["action"] == "import-check":
        return result
    add = {**new, **(differ if req.get("replace") is True else {})}
    if add:
        _save(data, {**s, **add})
    return {**result, "added": len(new), "replaced": len(add) - len(new)}


def find_raw(text: str) -> list[dict]:
    """本文の中の生の秘密: [{kind, start, end}]（値の位置）。参照・重なりは除く"""
    hits, taken = [], []
    for m in REF_RE.finditer(text):
        taken.append((m.start(), m.end()))
    for kind, rx in _COMPILED:
        for m in rx.finditer(text):
            g = "v" if "v" in rx.groupindex and m.group("v") else 0
            a, b = m.start(g), m.end(g)
            if any(a < y and x < b for x, y in taken):
                continue
            taken.append((a, b))
            hits.append({"kind": kind, "start": a, "end": b})
    return sorted(hits, key=lambda h: h["start"])


def redact(text: str) -> str:
    """Redact transient text without opening the vault or retaining a copy."""
    if not text:
        return text
    parts, pos = [], 0
    for hit in find_raw(text):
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
            and not _STRIPE_VALUE.search(v)}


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
