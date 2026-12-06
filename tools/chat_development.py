"""会話専用の worktree を作り、検証済みの変更をそのブランチに保存する。"""
from __future__ import annotations

import json
import os
import re
import shlex
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path


READY = "検証済み・自動コミット可"
GUIDANCE = (
    "この会話には専用の Git ブランチがあります。コードや資料の変更を検証し、"
    "作業コピーの差分すべてを確認して、一緒にコミットできる区切りにしてください。"
    f"検証に通りコミットできる場合だけ、返事の末尾に独立した1行で「{READY}」と書いてください。"
    "選択肢カードなどがあれば、その後に置き、コードブロックで囲まないでください。"
    "DayShirube がローカルコミットするので、Git のコミットやその承認依頼は不要です。"
    "検証できなかった場合は結果を報告してください。"
)
DIRECT_GUIDANCE = (
    "このチャットは DayShirube 本体で作業し、自分の変更だけをローカルに自動コミットできます。"
    "変更後に担当ファイルの git diff を見て自分の差分だけだと確認してください。"
    "コミットできる区切りなら、返事の末尾に独立した1行で「自動コミット: 」に続けて、"
    "担当ファイルのリポジトリ相対パスをキー、git hash-object -- <ファイル> が返したハッシュを値にした JSON を書いてください。"
    "この行は選択肢カードなどの後に置き、コードブロックで囲まないでください。"
    "削除したファイルの値は null にします。開始前から変更があったファイルや、ほかの変更が混ざったファイルは含めません。"
    "Git のコミットを実行したり、次の一手として本人にコミットを尋ねたりする必要はありません。"
    "検証が未完了ならその旨を報告してください。継続して直せる区切りならコミットに含めてかまいません。"
)
DIRECT_PREFIX = "自動コミット: "


def _git(cwd: Path, *args: str, git_dir: Path | None = None, allowed=(0,), hooks="/dev/null"):
    # 呼び出し元の Git 環境が、別リポジトリや index を指すことを防ぐ。
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    command = ["git", "-C", str(cwd), "--literal-pathspecs", "-c", f"core.hooksPath={hooks}"]
    if git_dir is not None:
        command += [f"--git-dir={git_dir}", f"--work-tree={cwd}"]
    result = subprocess.run([*command, *args], env=env, text=True, capture_output=True, timeout=60)
    if result.returncode not in allowed:
        raise ValueError(result.stderr.strip() or "Git の処理に失敗しました")
    return result


def available(source: Path) -> bool:
    return (source / ".git").exists()


def parent(workspace: Path) -> Path:
    return workspace.resolve() / ".bridge" / "chat-worktrees"


def managed(workspace: Path, cwd: Path) -> bool:
    return cwd.parent == parent(workspace) and bool(re.fullmatch(r"chat-[0-9a-f]{32}", cwd.name))


def create(source: Path, workspace: Path) -> Path:
    directory = parent(workspace)
    directory.mkdir(parents=True, exist_ok=True)
    if directory.resolve() != directory:
        raise ValueError("専用ブランチの作業場所にシンボリックリンクは使えません")
    cwd = directory / f"chat-{uuid.uuid4().hex}"
    _git(source, "worktree", "add", "-b", f"dayshirube/{cwd.name}", str(cwd), "HEAD")
    return cwd


def discard_unused(source: Path, cwd: Path) -> None:
    _git(source, "worktree", "remove", str(cwd))
    _git(source, "branch", "-d", f"dayshirube/{cwd.name}")


def _reply_line(events: list[dict], stopped: bool, exit_code: int) -> str:
    final = next((e for e in reversed(events) if e.get("k") == "done"), {})
    if stopped or exit_code or not final.get("ok"):
        return ""
    reply = next((e.get("text", "") for e in reversed(events) if e.get("k") == "text" and not e.get("sub")), "")
    return next(iter(reversed(reply.rstrip().splitlines())), "")


def _status(cwd: Path) -> dict[str, str]:
    output = _git(cwd, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all").stdout
    return {row[3:]: row[:2] for row in output.split("\0") if row}


def direct_start(cwd: Path) -> tuple[str, str, set[str]]:
    return (_git(cwd, "symbolic-ref", "HEAD").stdout.strip(),
            _git(cwd, "rev-parse", "HEAD").stdout.strip(), set(_status(cwd)))


def _check_git_operation(git_dir: Path) -> None:
    if any((git_dir / name).exists() for name in ("MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-apply", "rebase-merge", "sequencer")):
        raise ValueError("マージや履歴の操作が途中です")


def finish_direct(cwd: Path, baseline, events: list[dict], *, stopped: bool, exit_code: int, overlap=()) -> str:
    line = _reply_line(events, stopped, exit_code)
    if not line.startswith(DIRECT_PREFIX):
        return ""
    files = json.loads(line[len(DIRECT_PREFIX):])
    if not isinstance(files, dict) or not files or len(files) > 200:
        raise ValueError("コミット対象のファイル一覧を確認できません")
    for name, digest in files.items():
        path = Path(name)
        if (path.is_absolute() or path.as_posix() != name or any(part in ("..", ".git") for part in path.parts)
                or not path.parts or "\0" in name or (cwd / path).resolve() != cwd / path
                or (digest is not None and (not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", digest)))):
            raise ValueError("コミット対象のパスまたはハッシュを確認できません")
    branch, head, dirty = baseline
    if _git(cwd, "symbolic-ref", "HEAD").stdout.strip() != branch:
        raise ValueError("作業中にブランチが変わりました")
    committed = _git(cwd, "diff", "--name-only", "-z", head, "HEAD", "--", *files).stdout.split("\0")
    status = _status(cwd)
    conflicts = [name for name in files if name in dirty or name in committed or name in overlap
                 or status.get(name, "") not in (" M", " D", "??")]
    if conflicts:
        raise ValueError("会話の開始前からの変更、または並行作業の変更を含むファイルがあります。 " + "、".join(conflicts))
    _check_git_operation(Path(_git(cwd, "rev-parse", "--absolute-git-dir").stdout.strip()))
    with tempfile.TemporaryDirectory(prefix="dayshirube-commit-") as temp:
        hooks = Path(temp)
        manifest = hooks / "files.json"
        manifest.write_text(json.dumps({"branch": branch, "files": files}), encoding="utf-8")
        hook = hooks / "pre-commit"
        helper = " ".join(shlex.quote(str(arg)) for arg in (sys.executable, "-I", "-c", _VERIFY_COMMIT_INDEX, manifest))
        hook.write_text(f"#!/bin/sh\nexec {helper}\n", encoding="utf-8")
        hook.chmod(0o700)
        new = [name for name in files if status.get(name) == "??"]
        if new:
            if any(_git(cwd, "hash-object", "--", name).stdout.strip() != files[name] for name in new):
                raise ValueError("コミット直前に新しいファイルの内容が変わりました")
            _git(cwd, "add", "-N", "--", *new)
        result = _git(cwd, "commit", "--only", "-m", "DayShirube: 会話の変更を保存", "--", *files, hooks=hooks)
    saved = re.search(r"^\[[^\n]+ ([0-9a-f]+)\]", result.stdout, re.MULTILINE)
    if not saved:
        raise ValueError("Git のコミット番号を確認できません")
    return saved[1]


# Git が用意した index を確定前に照合する。稼働中に編集された本体のファイルを読み直さない。
_VERIFY_COMMIT_INDEX = r"""
import json, subprocess, sys
from pathlib import Path

manifest = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
if subprocess.check_output(["git", "symbolic-ref", "HEAD"], text=True).strip() != manifest["branch"]:
    sys.exit("コミット直前にブランチが変わりました")
files = manifest["files"]
if files:
    command = ["git", "--literal-pathspecs", "diff", "--cached", "--name-only", "--no-renames", "-z"]
    changed = set(subprocess.check_output(command, text=True).split("\0")) - {""}
    command = ["git", "--literal-pathspecs", "ls-files", "--stage", "-z", "--", *files]
    blobs = {}
    for row in subprocess.check_output(command, text=True).split("\0"):
        if row:
            info, name = row.split("\t", 1)
            mode, digest, stage = info.split()
            if mode not in ("100644", "100755") or stage != "0":
                sys.exit("自動コミット対象のファイル形式を確認できません")
            blobs[name] = digest
    if changed != set(files) or any(blobs.get(name) != digest for name, digest in files.items()):
        sys.exit("コミット直前に対象のファイルまたは内容が変わりました")
"""


def finish(source: Path, cwd: Path, events: list[dict], *, stopped: bool, exit_code: int) -> str:
    if _reply_line(events, stopped, exit_code) != READY:
        return ""

    common = Path(_git(source, "rev-parse", "--path-format=absolute", "--git-common-dir").stdout.strip())
    git_dir = common / "worktrees" / cwd.name
    # AI の作業コピーにある .git の指し先を使わず、本体が作った worktree とブランチを照合する。
    if cwd.resolve() != cwd or (git_dir / "gitdir").read_text().strip() != str(cwd / ".git"):
        raise ValueError("会話専用の作業コピーを確認できません")
    branch = f"refs/heads/dayshirube/{cwd.name}"
    if _git(cwd, "symbolic-ref", "HEAD", git_dir=git_dir).stdout.strip() != branch:
        raise ValueError("会話専用のブランチを確認できません")
    _check_git_operation(git_dir)

    def staged():
        return _git(cwd, "diff", "--cached", "--quiet", git_dir=git_dir, allowed=(0, 1)).returncode == 1

    if staged():
        raise ValueError("ステージ済みの変更があります")
    try:
        _git(cwd, "add", "-A", git_dir=git_dir)
        if not staged():
            return ""
        _git(cwd, "commit", "-m", "DayShirube: 検証済みの会話の変更を保存", git_dir=git_dir)
    except (ValueError, OSError, subprocess.SubprocessError):
        _git(cwd, "read-tree", "HEAD", git_dir=git_dir)
        raise
    return _git(cwd, "rev-parse", "--short", "HEAD", git_dir=git_dir).stdout.strip()
