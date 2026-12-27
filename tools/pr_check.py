"""What to fix before other people are asked to review or approve a pull request.

Asking somebody to approve again is the expensive part, so this looks only for what leads to that: a branch that is
behind its base, conflicts, changes that were left out, conflict markers and files that may hold secrets.

- check() fetches the base branch and compares. `tasks.py pr-check` prints it and keeps the result (save).
- gate() is asked before an AI chat runs `gh pr create` or `gh pr ready` (chat_outside.Guard). It runs no Git and uses no
  network, because it answers before the user approved anything in that folder: it reads the kept result and .git/HEAD.
- view() and file_between() are for the code screen: the same difference as the pull request, without fetching.
"""
from __future__ import annotations

import datetime as dt
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import threading
import time

import codeview
import git_runtime

FILE = "pr-check.json"
VALID_SECONDS = 30 * 60   # the base branch moves on, so an old result says little
KEEP = 50
FETCH_SECONDS = 30
NAME_RE = re.compile(r"(?![-/.])(?!.*(?:\.\.|//|@\{))[\w./+#@-]{1,200}(?<![/.])")
_ASKS = {"GitHub に PR を作成", "PR をレビュー待ちに変更"}   # command_facts.py: these ask other people
_LOCK = threading.Lock()


def _git(top: Path, *args: str, timeout: int = 15) -> str:
    return codeview._git(top, *args, timeout=timeout)


def _try(top: Path, *args: str) -> str | None:
    try:
        return _git(top, *args).strip()
    except (RuntimeError, OSError, subprocess.SubprocessError):
        return None


def _remote(top: Path) -> str | None:
    names = (_try(top, "remote") or "").split()
    return "origin" if "origin" in names else names[0] if names else None


def base_name(top: Path, remote: str | None, wanted: str | None = None) -> str | None:
    """The branch the pull request goes into: the one asked for, or the default branch of the remote."""
    if wanted:
        name = wanted.removeprefix(f"{remote}/")
        if not NAME_RE.fullmatch(name):
            raise ValueError("ブランチ名を確認してください")
        return name
    if remote:
        head = _try(top, "symbolic-ref", "--short", f"refs/remotes/{remote}/HEAD")
        if head:
            return head.removeprefix(f"{remote}/")
    for name in ("main", "master"):
        for ref in ([f"refs/remotes/{remote}/{name}"] if remote else []) + [f"refs/heads/{name}"]:
            if _try(top, "rev-parse", "--verify", "-q", ref):
                return name
    return None


def _base_ref(top: Path, remote: str | None, name: str) -> str | None:
    refs = ([f"refs/remotes/{remote}/{name}"] if remote else []) + [f"refs/heads/{name}"]
    return next((ref for ref in refs if _try(top, "rev-parse", "--verify", "-q", ref)), None)


def _fetch(top: Path, remote: str, name: str) -> str | None:
    """Bring the base branch up to date. The reason when that did not work."""
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="never")
    env.setdefault("GIT_SSH_COMMAND", "ssh -o BatchMode=yes")
    try:
        r = subprocess.run([git_runtime.require(), "-C", str(top), "fetch", "--quiet", "--no-tags", remote,
                            f"+refs/heads/{name}:refs/remotes/{remote}/{name}"],
                           capture_output=True, timeout=FETCH_SECONDS, env=env, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        return "時間内に取得できませんでした"
    if r.returncode == 0:
        return None
    lines = r.stderr.decode("utf-8", "replace").strip().splitlines()
    return re.sub(r"//[^/@\s]*@", "//", lines[0])[:200] if lines else "取得できませんでした"


def _conflicts(top: Path, base: str) -> list[str] | None:
    """Files that would conflict when base is merged into HEAD. None when this Git cannot tell (before 2.38)."""
    try:
        r = subprocess.run([git_runtime.require(), "-C", str(top), "-c", "core.quotepath=off", "merge-tree", "--write-tree",
                            "--name-only", "--no-messages", "-z", "HEAD", base], capture_output=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if r.returncode not in (0, 1):
        return None
    return sorted({n for n in r.stdout.decode("utf-8", "replace").split("\0")[1:] if n}) if r.returncode else []


def compare(top: Path, base: str) -> dict:
    """HEAD against base, the way a pull request shows it: from where the two parted."""
    parted = _try(top, "merge-base", base, "HEAD")
    if not parted:
        raise ValueError("比べる相手と共通の履歴がありません")
    behind, ahead = (int(n) for n in _git(top, "rev-list", "--left-right", "--count", f"{base}...HEAD").split())
    subjects = lambda span: _git(top, "log", "-n20", "--no-merges", "--format=%h %s", span).splitlines()
    files = codeview.diff_files(top, parted, "HEAD")
    theirs = set(filter(None, _git(top, "diff", "--name-only", "-z", parted, base).split("\0"))) if behind else set()
    return {"parted": parted, "behind": behind, "ahead": ahead, "commits": subjects(f"{base}..HEAD"),
            "missing": subjects(f"HEAD..{base}") if behind else [], "files": files,
            "conflicts": _conflicts(top, base) if behind else [],
            "both": sorted(theirs & {f["rel"] for f in files})}


def check(folder: Path, base: str | None = None) -> dict:
    """{ok, problems: [{k, text, files}], notes, ...}. Only what would make somebody review twice is a problem."""
    import codenotes
    top = codeview.repo_root(folder)
    if not top:
        raise ValueError("Git のリポジトリではありません")
    head = _try(top, "rev-parse", "--verify", "-q", "HEAD")
    if not head:
        raise ValueError("コミットがまだありません")
    remote = _remote(top)
    name = base_name(top, remote, base)
    if not name:
        raise ValueError("PR の相手のブランチが分かりません。--base で指定してください")
    problems, notes = [], []

    def problem(kind, text, files=()):
        problems.append({"k": kind, "text": text, "files": list(files)[:20]})

    failed = _fetch(top, remote, name) if remote else "リモートがありません"
    if failed:
        problem("stale", f"{name} の最新を取得できず、遅れとぶつかりを確かめきれません（{failed}）")
    ref = _base_ref(top, remote, name)
    if not ref:
        raise ValueError(f"{name} が見つかりません")
    branch = _try(top, "symbolic-ref", "--short", "-q", "HEAD")
    diff = compare(top, ref)
    if not branch:
        problem("branch", "ブランチの上にいません。作業用のブランチを作ってください")
    elif branch == name:
        problem("branch", f"{name} の上で作業しています。作業用のブランチに分けてください")
    elif not diff["ahead"]:
        problem("empty", f"{name} に無いコミットがありません")
    if diff["conflicts"]:
        problem("conflict", f"{name} の最新とぶつかるファイルがあります", diff["conflicts"])
    if diff["behind"]:
        problem("behind", f"{name} の新しいコミット {diff['behind']}件を取り込んでいません")
        if diff["conflicts"] is None:
            notes.append("この Git では、ぶつかりを先に調べられません（2.38 以降で調べられます）")
        if diff["both"] and not diff["conflicts"]:
            notes.append(f"{name} でも同じファイルが変わっています。取り込んだあとに中身を確かめてください: " + _names(diff["both"]))
    status = codeview.status_map(top)
    rel = lambda p: Path(p.rstrip("/")).relative_to(top).as_posix() + ("/" if p.endswith("/") else "")
    left = sorted(rel(p) for p, code in status.items() if code != "?")
    if left:
        problem("uncommitted", "コミットしていない変更があり、PR に入りません", left)
    new = sorted(rel(p) for p, code in status.items() if code == "?")
    if new:
        notes.append("Git に入れていないファイルがあります。入れ忘れでないか確かめてください: " + _names(new))
    marked = _markers(top, diff["parted"])
    if marked:
        problem("marker", "ぶつかりの印（<<<<<<< など）が残っています", marked)
    secret = _secrets(top, diff["parted"], codenotes.is_secret)
    values = [n for n in secret if n.endswith(".tfvars")]   # many Terraform repositories keep these in Git on purpose
    if values:
        notes.append("新しい .tfvars があります。秘密の値が無いか確かめてください: " + _names(values))
    if len(secret) > len(values):
        problem("secret", "秘密の値が入りうるファイルを新しく足しています", [n for n in secret if n not in values])
    return {"top": str(top), "head": head, "branch": branch, "base": name, "ok": not problems, "problems": problems, "notes": notes,
            "ahead": diff["ahead"], "behind": diff["behind"], "commits": diff["commits"], "missing": diff["missing"],
            "files": [{k: f[k] for k in ("rel", "st", "add", "del")} for f in diff["files"]]}


def _markers(top: Path, parted: str) -> list[str]:
    try:   # --check exits with 2 when it finds something
        r = subprocess.run([git_runtime.require(), "-C", str(top), "-c", "core.quotepath=off", "diff", "--check", parted, "HEAD"],
                           capture_output=True, timeout=15)
    except (OSError, subprocess.TimeoutExpired):
        return []
    rows = r.stdout.decode("utf-8", "replace").splitlines()
    return sorted({m[1] for row in rows if (m := re.match(r"(.+):\d+: leftover conflict marker$", row))})


def _secrets(top: Path, parted: str, is_secret) -> list[str]:
    """New files only: one that is already in the base branch was accepted there."""
    names = _git(top, "diff", "--name-only", "--diff-filter=A", "-z", parted, "HEAD").split("\0")
    return sorted(n for n in names if n and not n.endswith((".example", ".sample", ".template")) and is_secret(Path(n)))


def _names(names: list[str], limit: int = 5) -> str:
    return "、".join(names[:limit]) + (f" ほか{len(names) - limit}件" if len(names) > limit else "")


# ---- the result the gate reads ----
def _load(gen: Path) -> dict:
    try:
        rows = json.loads((gen / FILE).read_text(encoding="utf-8"))
        return rows if isinstance(rows, dict) else {}
    except (OSError, ValueError):
        return {}


def save(gen: Path, res: dict, accepted: str = "") -> None:
    row = {"head": res["head"], "base": res["base"], "at": time.time(), "problems": [p["text"] for p in res["problems"]],
           **({"accepted": accepted[:200]} if accepted else {})}
    with _LOCK:
        rows = {**_load(gen), res["top"]: row}
        rows = dict(sorted(rows.items(), key=lambda kv: kv[1].get("at", 0))[-KEEP:])
        gen.mkdir(parents=True, exist_ok=True)
        temp = gen / f"{FILE}.{os.getpid()}.tmp"
        temp.write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
        temp.replace(gen / FILE)


def head_of(folder: Path) -> tuple[Path, str] | None:
    """(top of the repository, commit of HEAD), only by reading files. None when that is not enough to tell."""
    try:
        folder = folder.resolve()
        top = next(d for d in (folder, *folder.parents) if (d / ".git").exists())
        git = top / ".git"
        if git.is_file():   # a linked worktree or a submodule
            git = (top / git.read_text(encoding="utf-8").partition("gitdir:")[2].strip()).resolve()
        common = git / "commondir"
        shared = (git / common.read_text(encoding="utf-8").strip()).resolve() if common.is_file() else git
        head = (git / "HEAD").read_text(encoding="utf-8").strip()
        if head.startswith("ref: "):
            ref = head[5:]
            loose = next((d / ref for d in (git, shared) if (d / ref).is_file()), None)
            if loose:
                head = loose.read_text(encoding="utf-8").strip()
            else:
                packed = (shared / "packed-refs").read_text(encoding="utf-8").splitlines()
                head = next(row.split()[0] for row in packed if row.endswith(f" {ref}"))
        return (top, head) if re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", head) else None
    except (OSError, ValueError, StopIteration):
        return None


def _request(command: str, cwd: str) -> tuple[Path, str | None] | None:
    """(folder, base branch named in the command) when the command asks other people to look at a pull request."""
    if not re.search(r"\bgh\b[\s\S]*\bpr\b[\s\S]*\b(?:create|ready)\b", command) or re.search(r"\s--(?:help|dry-run)\b", command):
        return None
    import command_facts
    found = [item.get("s") for row in command_facts.facts(command, cwd) if row["k"] == "send" for item in row["items"]]
    asks = _ASKS.intersection(found)
    if not asks or (asks == {"GitHub に PR を作成"} and re.search(r"\s(?:--draft|-d)(?=\s|$)", command)):   # a draft asks nobody yet
        return None
    folder = Path(cwd)
    moved = re.match(r"\s*cd\s+(\"[^\"]+\"|'[^']+'|[^\s;&|]+)\s*(?:&&|;|\n)", command)
    if moved:
        folder = folder / os.path.expanduser(shlex.split(moved[1])[0])
    base = re.search(r"\s(?:--base|-B)[=\s]+[\"']?([\w./+#@-]+)", command)
    return folder, base[1] if base else None


def gate(gen: Path, command: str, cwd: str) -> str | None:
    """Why the AI should not ask for a review yet, or None. An unknown state never blocks."""
    try:
        asked = _request(command, cwd)
        found = head_of(asked[0]) if asked else None
    except Exception:   # the hook blocks the command when this fails
        return None
    if not found:
        return None
    if re.search(r"\bgit\b[^\n;|&]*\s(?:commit|merge|rebase|pull|cherry-pick|reset|checkout|switch)\b[\s\S]*\bgh\b", command):
        return "コミットや取り込みと、PR を出すことは、別のコマンドに分けてください。あいだに人に頼む前の確認（pr-check）が入ります。"
    top, head = found
    base = asked[1]
    run = f"python3 {shlex.quote(str(Path(__file__).with_name('tasks.py')))} pr-check {shlex.quote(str(top))}" + (f" --base {shlex.quote(base)}" if base else "")
    row = _load(gen).get(str(top)) or {}
    fresh = row.get("head") == head and 0 <= time.time() - row.get("at", 0) <= VALID_SECONDS and (not base or base == row.get("base"))
    if not fresh:
        return ("人にレビューや承認を頼む前の確認が、今のコミットではまだです。先に次を実行し、出た問題を直してから、もう一度 PR を出してください: " + run)
    if row.get("problems") and not row.get("accepted"):
        return ("PR を出すと、承認の取り直しになりそうな問題が残っています: " + " / ".join(row["problems"]) +
                f"。直してから {run} をやり直してください。本人がこのまま出すと決めたときだけ、--accept \"理由\" を付けて実行します。")
    return None


# ---- command ----
def report(res: dict, accepted: str = "") -> str:
    add, gone = (sum(f[k] or 0 for f in res["files"]) for k in ("add", "del"))
    out = [f"{Path(res['top']).name}: {res['branch'] or '（ブランチなし）'} → {res['base']}"]
    if res["ok"]:
        out.append("✓ 承認の取り直しになりそうな問題は見つかりませんでした")
    else:
        out.append(f"✗ PR を出す前に直すこと {len(res['problems'])}件" + (f"（このまま出す: {accepted}）" if accepted else ""))
        for p in res["problems"]:
            out.append(f"  - {p['text']}" + (f": {_names(p['files'], 10)}" if p["files"] else ""))
    out += [f"  ・{n}" for n in res["notes"]]
    if res["missing"]:
        out += [f"{res['base']} の新しいコミット:", *(f"  {c}" for c in res["missing"][:5])]
    out.append(f"PR に入る差分: {len(res['files'])}ファイル +{add} −{gone}・コミット {res['ahead']}件")
    out += [f"  {f['st']} {f['rel']}" + (f" +{f['add']} −{f['del']}" if f["add"] is not None else "") for f in res["files"][:30]]
    if len(res["files"]) > 30:
        out.append(f"  ほか{len(res['files']) - 30}件")
    if res["ok"] or accepted:
        out.append("次に: このフォルダの試験と書式の確認（Terraform なら fmt・validate）を流し、変えた点とレビューする人が迷いそうな点を本人に短く伝えてから PR を出す。試験はここでは流していない")
    else:
        out.append("次に: 自分で直せるものは直し（取り込みは merge か rebase か、リポジトリの決まりに合わせる）、もう一度このコマンドで確かめる")
    return "\n".join(out)


def cli(gen: Path, args: list[str]) -> int:
    import argparse
    p = argparse.ArgumentParser(prog="tasks.py pr-check", description="人にレビューや承認を頼む前の確認")
    p.add_argument("folder", nargs="?", default=".")
    p.add_argument("--base", help="PR の相手のブランチ（省くとリモートの既定のブランチ）")
    p.add_argument("--accept", default="", metavar="理由", help="問題が残ったまま出すと本人が決めたとき")
    a = p.parse_args(args)
    try:
        res = check(Path(a.folder).expanduser(), a.base)
    except (ValueError, RuntimeError, OSError, subprocess.SubprocessError) as ex:
        print(f"確かめられませんでした: {ex}")
        return 2
    accepted = "" if res["ok"] else a.accept.strip()
    save(gen, res, accepted)
    print(report(res, accepted))
    return 0 if res["ok"] or accepted else 1


# ---- code screen ----
def view(target: Path) -> dict:
    """The whole difference from the base branch, as far as it was fetched."""
    top = codeview.repo_root(target)
    if not top:
        return {"repo": None, "files": []}
    remote = _remote(top)
    name = base_name(top, remote)
    ref = _base_ref(top, remote, name) if name else None
    res = {"repo": str(top), "repo_name": top.name, "base": name, "branch": _try(top, "symbolic-ref", "--short", "-q", "HEAD"), "files": []}
    if not ref or not _try(top, "rev-parse", "--verify", "-q", "HEAD"):
        return {**res, "base": None}
    diff = compare(top, ref)
    stamp = _try(top, "rev-parse", "--git-path", "FETCH_HEAD")
    try:
        fetched = dt.datetime.fromtimestamp((top / stamp).stat().st_mtime).strftime("%Y-%m-%d %H:%M") if stamp and remote else None
    except OSError:
        fetched = None
    return {**res, **{k: diff[k] for k in ("ahead", "behind", "conflicts", "files")}, "fetched": fetched,
            "from": diff["parted"], "to": _git(top, "rev-parse", "HEAD").strip()}


def file_between(target: Path, start: str, end: str, rel: str, old_rel: str | None = None) -> dict:
    top = codeview.repo_root(target)
    if not top:
        raise FileNotFoundError("Git のリポジトリではありません")
    return codeview.file_versions(top, start, end, rel, old_rel)
