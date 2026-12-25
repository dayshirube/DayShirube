"""資料の画面のコード表示（エディタ）で使う Git の情報: 最後のコミットからの変更・ファイルやフォルダの履歴・コミットごとの差分。

tasks.py serve の /api/code から呼ぶ。読むだけ（git status / log / show）。コミット・書き換えはしない。
パスの検査（登録フォルダの中か・隠しフォルダでないか）は呼ぶ側（12_docs.py の doc_safe_any）で済ませてから渡す。
"""
from __future__ import annotations

import re
import subprocess
from pathlib import Path

import git_runtime

MAX_BLOB = 2_000_000          # 差分に出すファイルの大きさの上限（コードの表示と同じ 2MB）
TOO_LARGE = "（大きすぎるファイルなので出しません。2MB まで）\n"
SHA_RE = re.compile(r"^[0-9a-f]{4,40}$")
SECRET_NAMES = re.compile(r"(^|/)\.env(\.|$)")   # .env は出さない（資料の一覧と同じ）


def _git(root: Path, *args: str, binary: bool = False, timeout: int = 15):
    r = subprocess.run([git_runtime.require(), "-C", str(root), "-c", "core.quotepath=off", *args],
                       capture_output=True, timeout=timeout)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode("utf-8", "replace").strip() or f"git {args[0]} に失敗")
    return r.stdout if binary else r.stdout.decode("utf-8", "replace")


def repo_root(p: Path) -> Path | None:
    """p（ファイルかフォルダ）が入っている Git リポジトリの一番上。リポジトリでなければ None"""
    d = p if p.is_dir() else p.parent
    try:
        out = _git(d, "rev-parse", "--show-toplevel", timeout=5).strip()
        return Path(out).resolve() if out else None
    except Exception:
        return None


def _text(b: bytes | None) -> str | None:
    if b is None:
        return None
    if len(b) > MAX_BLOB:
        return TOO_LARGE
    if b"\0" in b[:8000]:
        return "（バイナリのファイルなので出しません）\n"
    return b.decode("utf-8", "replace").replace("\r\n", "\n")


def _blob_text(root: Path, rev: str, rel: str) -> str | None:
    """rev の時点の rel の中身。無ければ None"""
    try:
        if int(_git(root, "cat-file", "-s", f"{rev}:{rel}")) > MAX_BLOB:
            return TOO_LARGE
        return _text(_git(root, "cat-file", "blob", f"{rev}:{rel}", binary=True))
    except Exception:
        return None


def status_map(root: Path) -> dict[str, str]:
    """最後のコミットからの変更 {絶対パス: 記号}。記号は M（変更）・A（追加）・D（削除）・R（名前の変更）・?（Git にまだ入れていない）。
    フォルダごと Git に入れていないときは、そのフォルダのパスに「/」を付けて ? で返す。"""
    top = repo_root(root)
    if not top:
        return {}
    try:
        _git(top, "rev-parse", "--verify", "-q", "HEAD", timeout=5)   # コミットが1つも無いリポジトリは、全部が未登録になるので印を付けない
    except Exception:
        return {}
    try:
        out = _git(top, "status", "--porcelain=v1", "-z", "--untracked-files=normal", timeout=8)
    except Exception:
        return {}
    res, items, i = {}, out.split("\0"), 0
    while i < len(items):
        e = items[i]
        i += 1
        if len(e) < 4:
            continue
        xy, rel = e[:2], e[3:]
        if xy[0] in "RC":
            i += 1   # 名前の変更は、次の項目が元の名前
        code = "?" if xy == "??" else "D" if "D" in xy else "A" if "A" in xy else "R" if "R" in xy else "M"
        res[str(top / rel) + ("/" if rel.endswith("/") else "")] = code
    return {k.rstrip("/") + ("/" if k.endswith("/") else ""): v for k, v in res.items()}


def changes(f: Path) -> dict:
    """ファイルの、最後のコミット（HEAD）と今の中身。リポジトリ全体の変更の一覧も付ける（ほかに何が変わったか）"""
    top = repo_root(f)
    if not top:
        return {"repo": None, "changed": False, "files": []}
    rel = f.relative_to(top).as_posix()
    head = _blob_text(top, "HEAD", rel)
    with f.open("rb") as stream:
        cur = _text(stream.read(MAX_BLOB + 1))
    files = []
    for p, code in sorted(status_map(top).items()):
        r = Path(p.rstrip("/")).relative_to(top).as_posix()
        if SECRET_NAMES.search(r) or any(x.startswith(".") for x in r.split("/")):
            continue
        files.append({"path": p.rstrip("/"), "rel": r + ("/" if p.endswith("/") else ""), "st": code})
    changed = (head or "") != (cur or "")
    return {"repo": str(top), "repo_name": top.name, "rel": rel, "tracked": head is not None,
            "old": head or "", "new": cur or "", "changed": changed, "files": files,
            "latest": None if changed else latest_commit(top, rel)}


def latest_commit(top: Path, rel: str) -> dict | None:
    """The newest commit on any local or remote branch that touched rel, and whether HEAD already has it.

    An assistant often commits on a feature branch and switches back to main, so HEAD alone would show nothing."""
    try:
        sha = _git(top, "log", "-n1", "--date-order", "--no-merges", "--format=%H", "HEAD", "--branches", "--remotes", "--", f":(literal){rel}").strip()
        if not sha:
            return None
        res = commit(top, sha)
        in_head = not _git(top, "rev-list", "-n1", sha, "^HEAD").strip()
        branches = [] if in_head else _git(top, "for-each-ref", f"--contains={sha}", "--format=%(refname:short)", "refs/heads", "refs/remotes").split()
        return {**res, "in_head": in_head, "branch": branches[0] if branches else None}
    except (RuntimeError, ValueError, OSError, subprocess.TimeoutExpired):
        return None


LOG_FMT = "%H%x1f%h%x1f%ad%x1f%an%x1f%s%x1e"


def log(target: Path, n: int = 60) -> dict:
    """ファイルかフォルダに関わるコミットの一覧（新しい順）。名前の変更もたどる（ファイルのとき）"""
    top = repo_root(target)
    if not top:
        return {"repo": None, "commits": []}
    rel = target.relative_to(top).as_posix() or "."
    args = ["log", f"-n{max(1, min(int(n), 300))}", "--date=format:%Y-%m-%d %H:%M", f"--format={LOG_FMT}", "--shortstat"]
    if target.is_file():
        args.append("--follow")
    out = _git(top, *args, "--", rel)
    commits = []
    # 出力は「頭\x1e（空行）shortstat の行（次の頭）…」の順。\x1f を含む行が頭、含まない行は直前のコミットの shortstat
    for line in out.replace("\x1e", "\n").split("\n"):
        if "\x1f" in line:
            sha, short, date, author, subject = (line.split("\x1f") + [""] * 5)[:5]
            commits.append({"sha": sha, "short": short, "date": date, "author": author, "subject": subject, "stat": ""})
        elif line.strip() and commits:
            commits[-1]["stat"] = line.strip()
    return {"repo": str(top), "repo_name": top.name, "rel": rel, "is_file": target.is_file(), "commits": commits}


def diff_files(top: Path, base: str, new: str) -> list[dict]:
    """The files that differ between two commits, with the number of added and removed lines."""
    num = _git(top, "diff", "--numstat", "-z", "-M", base, new)
    names = _git(top, "diff", "--name-status", "-z", "-M", base, new).split("\0")
    st, i = {}, 0
    while i < len(names):
        code = names[i]
        if not code:
            i += 1
            continue
        if code[0] in "RC":
            st[names[i + 2]] = (code[0], names[i + 1])
            i += 3
        else:
            st[names[i + 1]] = (code[0], None)
            i += 2
    files, parts, i = [], num.split("\0"), 0
    while i < len(parts):
        p = parts[i]
        if not p:
            i += 1
            continue
        a, d, name = (p.split("\t", 2) + ["", ""])[:3]
        if not name:   # 名前の変更: 「a\td\t」の後に元の名前・新しい名前
            name, i = parts[i + 2], i + 3
        else:
            i += 1
        if SECRET_NAMES.search(name):
            continue
        code, old = st.get(name, ("M", None))
        files.append({"rel": name, "path": str(top / name), "old_rel": old, "st": code,
                      "add": None if a == "-" else int(a or 0), "del": None if d == "-" else int(d or 0)})
    return files


def commit(root_hint: Path, sha: str) -> dict:
    """コミットの説明と、変えたファイルの一覧（追加・削除の行数つき）"""
    if not SHA_RE.match(sha or ""):
        raise ValueError("コミットの指定が不正です")
    top = repo_root(root_hint)
    if not top:
        raise FileNotFoundError("Git のリポジトリではありません")
    meta = _git(top, "show", "-s", "--date=format:%Y-%m-%d %H:%M", "--format=%H%x1f%h%x1f%ad%x1f%an%x1f%s%x1f%b%x1f%P", sha)
    full, short, date, author, subject, body, parents = (meta.split("\x1f") + [""] * 7)[:7]
    first = parents.split()[0] if parents.split() else None
    # 最初のコミット（親なし）は空の木と比べる
    base = first or _git(top, "hash-object", "-t", "tree", "/dev/null").strip()
    return {"repo": str(top), "repo_name": top.name, "sha": full, "short": short, "date": date, "author": author,
            "subject": subject, "body": body.strip(), "parent": first, "files": diff_files(top, base, full)}


def file_at(root_hint: Path, sha: str, rel: str, old_rel: str | None = None) -> dict:
    """コミット sha で rel がどう変わったか（親の時点の中身と、そのコミットの時点の中身）"""
    if not SHA_RE.match(sha or ""):
        raise ValueError("コミットの指定が不正です")
    top = repo_root(root_hint)
    if not top:
        raise FileNotFoundError("Git のリポジトリではありません")
    parent = (_git(top, "rev-parse", f"{sha}^", timeout=5).strip() if _git(top, "show", "-s", "--format=%P", sha).strip() else None)
    return {**file_versions(top, parent, sha, rel, old_rel), "sha": sha}


def file_versions(top: Path, start: str | None, end: str, rel: str, old_rel: str | None = None) -> dict:
    """The text of one file in two commits (no start: the file is new)."""
    if not all(SHA_RE.match(sha) for sha in (start or end, end)):
        raise ValueError("コミットの指定が不正です")
    for r in (rel, old_rel or rel):
        if r.startswith("/") or ".." in r.split("/") or SECRET_NAMES.search(r):
            raise PermissionError("このファイルは出せません")
    new = _blob_text(top, end, rel)
    old = _blob_text(top, start, old_rel or rel) if start else None
    return {"repo": str(top), "rel": rel, "path": str(top / rel), "old": old or "", "new": new or "",
            "added": old is None, "deleted": new is None}
