#!/usr/bin/env python3
"""PC 間の同期（2台以上の PC で、同じワークスペースを使う）。

ワークスペースの Git に、非公開のリモート（GitHub の非公開リポジトリなど）を1つ付け、
Bridge が自動で取り込み（pull）と送り出し（push）をする。リモートが無ければ何もしない（これまでどおり PC の中だけ）。

  取り込み: serve の起動時と数分おき・会話の開始時（SessionStart のフック）
  送り出し: 自動コミット（backup）のたびに、裏で
  競合:     同じ所を両方の PC で変えたときは、混ぜずに元へ戻して知らせる（.bridge/pcsync.json。会話の開始時に Claude へ渡す）

設定（ワークスペースの data/profile.yaml。無くても、リモートがあれば動く）:
  sync:
    auto: true        # false で自動の取り込み・送り出しを止める（手で tasks.py pcsync now）
    every_min: 5      # serve が取り込む間隔

PC ごとの設定（同期しない。ワークスペースの data/local.yaml。.gitignore に入れる）:
  paths:
    - {from: /Users/you/Developer, to: /home/you/dev}   # 同期したデータのパスを、この PC の場所に読み替える
  skip: [gcal_memo, gcal_push, recurring, plan_draft, routines]   # この PC では止める自動の処理（2台で serve を同時に動かすとき、片方で止める）
  書かなくても、別の PC のホーム（/Users/<名前>/… ・/home/<名前>/…）は、この PC のホームに読み替える。

使い方（tasks.py から呼ぶ）:
  tasks.py pcsync                 状態
  tasks.py pcsync init <URL>      この PC のワークスペースをリモートへつなぎ、最初の送り出しをする（1台目）
  tasks.py pcsync now             今すぐ取り込んで送り出す
  tasks.py pcsync pull | push     片方だけ
2台目は、リモートを clone してから本体につなぐ:
  git clone <URL> <ワークスペース> && python3 <本体>/tools/setup.py <ワークスペース> --link
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import subprocess
import sys
from pathlib import Path

import git_runtime

REMOTE = "origin"


# ---------- PC ごとのパスの読み替え ----------
_MAP_CACHE: dict = {}
_HOME_RE = re.compile(r"^(?:/(?:Users|home)|/mnt/[A-Za-z]/Users|[A-Za-z]:[\\/]Users)[\\/][^\\/]+(?=[\\/]|$)", re.I)   # Mac・Linux・WSL から見た Windows・Windows のホーム


def local_conf(root: Path) -> dict:
    """この PC だけの設定（data/local.yaml。同期されない）。無ければ空。"""
    f = root / "data" / "local.yaml"
    try:
        mt = f.stat().st_mtime
    except OSError:
        return {}
    c = _MAP_CACHE.get(str(f))
    if c and c[0] == mt:
        return c[1]
    conf = {}
    try:
        import yaml
        conf = yaml.safe_load(f.read_text(encoding="utf-8")) or {}
        if not isinstance(conf, dict):
            conf = {}
    except Exception as ex:
        sys.stderr.write(f"data/local.yaml を読めません: {ex}\n")
    _MAP_CACHE[str(f)] = (mt, conf)
    return conf


def local_off(root: Path, name: str) -> bool:
    """この PC では止める自動の処理か（data/local.yaml の skip: [gcal_memo, gcal_push, recurring, plan_draft, routines]）。
    2台で serve を同時に動かすとき、同じ処理を両方でしないように、片方で止める。
    （キーを off にしないのは、YAML が off を false と読むため）"""
    off = local_conf(root).get("skip") or []
    return name in ([off] if isinstance(off, str) else [str(x) for x in off])


def this_os() -> str:
    """この PC の種類: mac / wsl / linux / windows"""
    if sys.platform == "darwin":
        return "mac"
    if sys.platform.startswith("win"):
        return "windows"
    try:
        if os.environ.get("WSL_DISTRO_NAME") or "microsoft" in os.uname().release.lower():
            return "wsl"
    except Exception:
        pass
    return "linux"


def _path_map(root: Path) -> list[tuple[str, str]]:
    pairs = []
    for m in local_conf(root).get("paths") or []:
        if not isinstance(m, dict):
            continue
        a, b = str(m.get("from") or "").rstrip("/"), str(m.get("to") or "").rstrip("/")
        if a and b:
            pairs.append((a, os.path.expanduser(b)))
    pairs.sort(key=lambda x: -len(x[0]))   # 長い（細かい）指定を先に
    return pairs


def _join_home(home: str, rest: str) -> str:
    """ホームの後ろ（/Developer/x や \\Developer\\x）を、この PC の区切りでつなぐ。"""
    parts = [x for x in re.split(r"[\\/]", rest) if x]
    return str(Path(home, *parts))


def local_path(p, root: Path) -> str:
    """同期したデータに書かれたパスを、この PC のパスにする。
    1. data/local.yaml の paths（from → to）  2. 別の PC のホーム → この PC のホーム（元のパスがこの PC に無いときだけ）
    Mac（/Users/…）・Linux（/home/…）・Windows（C:\\Users\\…）のどれで書いたパスも、どの PC でも読み替える。"""
    s = str(p or "")
    if not s:
        return s
    if s.startswith("~"):
        s = os.path.expanduser(s)
    for a, b in _path_map(root):
        if s == a or s.startswith(a + "/") or s.startswith(a + "\\"):
            return _join_home(b, s[len(a):]) if s != a else b
    m = _HOME_RE.match(s)
    home = str(Path.home())
    if m and os.path.normcase(m.group(0)) != os.path.normcase(home) and not os.path.exists(s):
        return _join_home(home, s[m.end():])
    return s


# ---------- Git ----------
def _git(root: Path, *a, timeout: int = 60):
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}   # 認証を聞かれて止まらないように（裏で動くため）
    return subprocess.run([git_runtime.require(), "-C", str(root), "-c", "core.quotepath=false", *a],
                          capture_output=True, text=True, timeout=timeout, env=env)


def has_remote(root: Path) -> bool:
    """リモート（origin）があるか。backup のたびに呼ぶので、git を起動せずに設定ファイルを見る。"""
    try:
        return f'[remote "{REMOTE}"]' in (root / ".git" / "config").read_text(encoding="utf-8", errors="replace")
    except OSError:
        return False


def settings(profile: dict) -> dict:
    s = (profile or {}).get("sync") or {}
    return {"auto": s.get("auto", True) is not False, "every_min": max(1, int(s.get("every_min") or 5))}


def auto_on(root: Path, profile: dict) -> bool:
    return has_remote(root) and settings(profile)["auto"]


def _branch(root: Path) -> str:
    return _git(root, "rev-parse", "--abbrev-ref", "HEAD").stdout.strip() or "master"


def _state_file(gen: Path) -> Path:
    return gen / "pcsync.json"


def load_state(gen: Path) -> dict:
    try:
        return json.loads(_state_file(gen).read_text(encoding="utf-8"))
    except Exception:
        return {}


def _save_state(gen: Path, **kv) -> dict:
    st = load_state(gen)
    if "error" in kv:   # error_since: when the current run of failures began (cleared on success)
        if kv["error"] is None:
            kv["error_since"] = None
        elif not st.get("error_since"):
            kv["error_since"] = kv.get("error_at") or _now()
    for k, v in kv.items():
        if v is None:
            st.pop(k, None)
        else:
            st[k] = v
    try:
        gen.mkdir(parents=True, exist_ok=True)
        _state_file(gen).write_text(json.dumps(st, ensure_ascii=False, indent=1), encoding="utf-8")
    except OSError:
        pass
    return st


def _now() -> str:
    return dt.datetime.now().isoformat(timespec="seconds")


class _Lock:
    """取り込み・送り出しを1つずつにする（serve・フック・CLI が同時に動いても混ざらないように）。"""
    def __init__(self, gen: Path):
        self.f, self.gen = None, gen

    def __enter__(self):
        try:
            import fcntl
            self.gen.mkdir(parents=True, exist_ok=True)
            self.f = open(self.gen / "pcsync.lock", "w")
            fcntl.flock(self.f, fcntl.LOCK_EX)
        except Exception:
            self.f = None
        return self

    def __exit__(self, *a):
        if self.f:
            self.f.close()


def merging(root: Path) -> bool:
    """マージの途中（競合を手で直しているところ）。この間は自動コミットも同期もしない。"""
    return (root / ".git" / "MERGE_HEAD").exists()


def _short_err(r) -> str:
    t = (r.stderr or r.stdout or "").strip().splitlines()
    return (t[-1] if t else "失敗")[:200]


def _pull(root: Path, gen: Path) -> dict:
    if merging(root):
        return {"ok": False, "skip": "マージの途中です（競合を直してコミットすると再開します）"}
    if _git(root, "status", "--porcelain").stdout.strip():
        return {"ok": False, "skip": "コミットしていない変更があります"}
    br = _branch(root)
    r = _git(root, "fetch", "-q", REMOTE, timeout=90)
    if r.returncode != 0:
        _save_state(gen, error=f"取り込めません（{_short_err(r)}）", error_at=_now())
        return {"ok": False, "error": _short_err(r)}
    up = f"{REMOTE}/{br}"
    if _git(root, "rev-parse", "-q", "--verify", up).returncode != 0:
        _save_state(gen, error=None, error_at=None, last_pull=_now())
        return {"ok": True, "changed": False, "note": "リモートにまだ何もありません"}
    c = _git(root, "rev-list", "--left-right", "--count", f"HEAD...{up}").stdout.split()
    ahead, behind = (int(c[0]), int(c[1])) if len(c) == 2 else (0, 0)
    if behind == 0:
        _save_state(gen, error=None, error_at=None, conflict=None, last_pull=_now())
        return {"ok": True, "changed": False, "ahead": ahead}
    before = _git(root, "rev-parse", "HEAD").stdout.strip()
    if merging(root):   # fetch のあいだに、手でマージを始めた（下の abort で、その作業を消さないように）
        return {"ok": False, "skip": "マージの途中です（競合を直してコミットすると再開します）"}
    if ahead == 0:
        r = _git(root, "merge", "-q", "--ff-only", up)
    else:   # 両方の PC で進んでいる: 混ぜる（名前・メールが未設定の環境でもコミットできるように）
        ident = [] if _git(root, "config", "user.email").stdout.strip() else ["-c", "user.name=Bridge", "-c", "user.email=bridge@localhost"]
        r = _git(root, *ident, "merge", "-q", "--no-edit", "-m", f"同期: ほかの PC の変更を取り込み（{behind}件）", up)
    if r.returncode != 0:
        files = [l for l in _git(root, "diff", "--name-only", "--diff-filter=U").stdout.splitlines() if l.strip()]
        _git(root, "merge", "--abort")
        if _git(root, "rev-parse", "HEAD").stdout.strip() != before:   # 念のため（abort で戻らないことは無いはず）
            _git(root, "reset", "-q", "--merge", before)
        _save_state(gen, conflict={"files": files, "at": _now(), "remote": up, "behind": behind, "ahead": ahead,
                                   "detail": "" if files else _short_err(r)}, error=None, error_at=None)
        return {"ok": False, "conflict": files or [_short_err(r)]}
    names = [l for l in _git(root, "diff", "--name-only", before, "HEAD").stdout.splitlines() if l.strip()]
    _save_state(gen, error=None, error_at=None, conflict=None, last_pull=_now(), last_pulled=_now(),
                last_pulled_files=names[:20])
    return {"ok": True, "changed": True, "files": names, "merged": ahead > 0, "behind": behind}


def pull(root: Path, gen: Path) -> dict:
    """ほかの PC の変更を取り込む。先にコミットしておくこと（tasks.py の側で backup してから呼ぶ）。"""
    if not has_remote(root):
        return {"ok": False, "skip": "リモートがありません（tasks.py pcsync init <URL>）"}
    with _Lock(gen):
        r = _pull(root, gen)
    if r.get("skip") == "コミットしていない変更があります":   # 続いたら知らせる（problem）
        if not load_state(gen).get("blocked_at"):
            _save_state(gen, blocked_at=_now())
    elif r.get("ok"):
        _save_state(gen, blocked_at=None)
    return r


def push(root: Path, gen: Path) -> dict:
    """この PC のコミットを送り出す。リモートが先に進んでいたら、取り込んでからもう一度送る。"""
    if not has_remote(root):
        return {"ok": False, "skip": "リモートがありません（tasks.py pcsync init <URL>）"}
    with _Lock(gen):
        if merging(root):
            return {"ok": False, "skip": "マージの途中です"}
        br = _branch(root)
        up = f"{REMOTE}/{br}"
        head = _git(root, "rev-parse", "HEAD").stdout.strip()
        if head and head == _git(root, "rev-parse", "-q", "--verify", up).stdout.strip():
            return {"ok": True, "pushed": False}   # 送るものが無い（通信しない）
        known = _git(root, "rev-parse", "-q", "--verify", up).returncode == 0
        if known and load_state(gen).get("conflict") and _git(root, "merge-base", "--is-ancestor", up, "HEAD").returncode != 0:
            return {"ok": False, "skip": "競合を直すまで送れません（Claude に「同期の競合を直して」と頼む）"}   # 送っても断られ、また取り込みを試すだけ
        r = _git(root, "push", "-q", "-u", REMOTE, f"HEAD:{br}", timeout=120)
        if r.returncode != 0 and re.search(r"rejected|non-fast-forward|fetch first", r.stderr or ""):
            p = _pull(root, gen)
            if not p.get("ok"):
                return {"ok": False, **{k: v for k, v in p.items() if k != "ok"}}
            r = _git(root, "push", "-q", "-u", REMOTE, f"HEAD:{br}", timeout=120)
            if r.returncode == 0:
                _save_state(gen, error=None, error_at=None, last_push=_now())
                return {"ok": True, "pushed": True, "pulled": p}
        if r.returncode != 0:
            _save_state(gen, error=f"送り出せません（{_short_err(r)}）", error_at=_now())
            return {"ok": False, "error": _short_err(r)}
        _save_state(gen, error=None, error_at=None, conflict=None, last_push=_now())
        return {"ok": True, "pushed": True}


def push_bg(tasks_py: Path, root: Path) -> None:
    """裏で送り出す（すぐ戻る）。自動コミットのたびに呼ぶ。"""
    if not has_remote(root):
        return
    try:
        subprocess.Popen([sys.executable, str(tasks_py), "pcsync", "push", "--quiet"], cwd=str(root),
                         env={**os.environ, "BRIDGE_HOME": str(root)}, stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    except Exception:
        pass


def init(root: Path, gen: Path, url: str) -> dict:
    """リモートをつなぎ、最初の送り出しをする。リモートに既に中身があるときは、取り込んでから送る。"""
    url = str(url or "").strip()
    if not re.match(r"^(https://|git@|ssh://|/|~|file://)", url):
        raise ValueError("リモートの URL を渡してください（例: https://github.com/<自分>/<非公開リポジトリ>.git）")
    if not (root / ".git").exists():
        raise ValueError("ワークスペースが Git の管理下にありません（tools/setup.py でつなぎ直してください）")
    cur = _git(root, "remote", "get-url", REMOTE).stdout.strip()
    if cur and cur != url:
        raise ValueError(f"別のリモートが付いています: {cur}（変えるなら git remote set-url {REMOTE} <URL>）")
    if not cur:
        r = _git(root, "remote", "add", REMOTE, url)
        if r.returncode != 0:
            raise ValueError(_short_err(r))
    res = push(root, gen)
    if not res.get("ok"):
        raise ValueError("最初の送り出しに失敗: " + str(res.get("error") or res.get("conflict") or res.get("skip")))
    return {"url": url, "branch": _branch(root)}


def brief(gen: Path, root: Path) -> str:
    """会話の開始時に Claude へ渡す1〜数行。問題（競合・失敗）と、直近に取り込んだ変更だけ。"""
    if not has_remote(root):
        return ""
    st, out = load_state(gen), []
    c = st.get("conflict")
    if c:
        out.append(f"⚠ ほかの PC の変更と競合していて、取り込めていません（{c.get('at', '')[:16]}〜。この PC は元のまま）。"
                   f"競合: {'、'.join(c.get('files') or []) or c.get('detail') or '不明'}。"
                   f"本人に伝え、頼まれたら `git merge {c.get('remote', 'origin/master')}` で両方の変更を残す形に直してコミットし、`tasks.py pcsync now` で送る（共通ルールの「PC 間の同期」）。")
    elif merging(root):
        out.append("⚠ マージの途中です（競合を直している）。直し終えたらコミットする。それまで自動バックアップと同期は止まります。")
    if st.get("error") and _error_problem(st):   # brief network blips retry on their own; don't mention them
        out.append(f"同期できていません: {st['error']}（{str(st.get('error_at', ''))[:16]}。圏外なら次につながったとき自動で送ります）")
    if st.get("check"):
        out.append("ほかの PC の変更を取り込んだあと、データのチェックに失敗しています（同じ ID のタスクが両方の PC で作られた、など）。"
                   "本人に伝えて直す:\n" + str(st["check"]))
    return "\n".join(out)


BLOCKED_MIN = 15   # コミットしていない変更で取り込めない状態が、これより続いたら知らせる
ERROR_QUIET_MIN = 60   # network failures retry on their own; only surface them once they last this long

_NETWORK_ERR = re.compile(r"CONNECT tunnel|proxy|Could not resolve|resolve host|timed out|Failed to connect|Connection (refused|reset|closed)|Network is unreachable|SSL|TLS|early EOF|unexpected disconnect", re.I)
_AUTH_ERR = re.compile(r"Username|Authentication|could not read|denied|Repository not found|returned error: 40[13]|\b40[13]\b", re.I)


def _error_problem(st: dict) -> str:
    """One short line for a push/pull failure. Raw git output stays in `tasks.py pcsync`."""
    err = str(st.get("error") or "")
    if _AUTH_ERR.search(err) and not _NETWORK_ERR.search(err):
        return "GitHub にログインできていないため、同期できていません（`gh auth login` と `gh auth setup-git` で直ります）"
    since = st.get("error_since") or st.get("error_at") or ""
    try:
        mins = (dt.datetime.now() - dt.datetime.fromisoformat(since)).total_seconds() / 60
    except ValueError:
        mins = 0
    if mins < ERROR_QUIET_MIN:
        return ""
    hours = int(mins // 60)
    return f"{hours}時間ほど同期できていません。つながると自動で再開します（詳しくは Claude に「同期の状態は？」）"


def problem(root: Path, gen: Path) -> str:
    """同期が止まっているときの1行（画面の今日・tasks.py check に出す）。問題がなければ空。"""
    if not has_remote(root):
        return ""
    st = load_state(gen)
    c = st.get("conflict")
    if c:
        return f"ほかの PC の変更と競合していて、同期が止まっています（{'、'.join(c.get('files') or []) or c.get('detail') or '不明'}）。Claude に「同期の競合を直して」と頼んでください"
    if merging(root):
        return "競合を直している途中（マージの途中）なので、同期が止まっています。直してコミットすると再開します"
    if st.get("error"):
        return _error_problem(st)
    b = st.get("blocked_at")
    if b:
        try:
            mins = (dt.datetime.now() - dt.datetime.fromisoformat(b)).total_seconds() / 60
        except ValueError:
            mins = 0
        if mins >= BLOCKED_MIN:
            return f"コミットしていない変更があるため、{int(mins)}分ほど同期できていません。`tasks.py backup` でコミットするか、`git status` で確かめてください"
    if not st.get("last_pull") and not st.get("last_push"):
        return "まだ一度も同期していません。serve を起動するか `tasks.py pcsync now` を実行してください"
    return ""


def status_text(root: Path, gen: Path, profile: dict) -> str:
    if not has_remote(root):
        return ("PC 間の同期: 未設定（このワークスペースは、この PC の中だけ）\n"
                "  始めるには: 非公開のリポジトリを作り、tasks.py pcsync init <URL>")
    st, s = load_state(gen), settings(profile)
    br = _branch(root)
    c = _git(root, "rev-list", "--left-right", "--count", f"HEAD...{REMOTE}/{br}").stdout.split()
    lines = [f"PC 間の同期: {'自動' if s['auto'] else '手動（profile.yaml の sync.auto: false）'}（取り込みは {s['every_min']} 分おき）",
             f"  リモート: {_git(root, 'remote', 'get-url', REMOTE).stdout.strip()}（{br}）",
             f"  最後の取り込み: {str(st.get('last_pull') or 'まだ')[:16]}　最後の送り出し: {str(st.get('last_push') or 'まだ')[:16]}"]
    if len(c) == 2 and (c[0] != "0" or c[1] != "0"):
        lines.append(f"  まだ送っていない: {c[0]}件　まだ取り込んでいない: {c[1]}件（最後に確かめた時点）")
    if st.get("conflict"):
        lines.append("  ⚠ 競合: " + ("、".join(st["conflict"].get("files") or []) or st["conflict"].get("detail") or ""))
    if merging(root):
        lines.append("  ⚠ マージの途中です")
    if st.get("error"):
        lines.append(f"  ⚠ {st['error']}（{str(st.get('error_at', ''))[:16]}）")
    elif (pr := problem(root, gen)) and not st.get("conflict") and not merging(root):
        lines.append(f"  ⚠ {pr}")
    return "\n".join(lines)
