"""会話専用の worktree を作り、検証済みの変更をそのブランチに保存する。"""
from __future__ import annotations

import json
import os
import re
import subprocess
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
    "変更後に担当ファイルの git diff を確認してください。"
    "コミットできる区切りなら、返事の末尾に独立した1行で「自動コミット: 」に続けて、"
    "担当ファイルのリポジトリ相対パスをキー、git hash-object -- <ファイル> が返したハッシュを値にした JSON を書いてください。"
    "この行は選択肢カードなどの後に置き、コードブロックで囲まないでください。"
    "削除したファイルの値は null にします。開始前から変更があったファイルも含めてかまいません（DayShirube が今回の差分だけをコミットし、前からの変更は残します）。ほかの会話が同時に編集しているファイルは含めません。"
    "Git のコミットを実行したり、次の一手として本人にコミットを尋ねたりする必要はありません。"
    "検証が未完了ならその旨を報告してください。継続して直せる区切りならコミットに含めてかまいません。"
)
DIRECT_PREFIX = "自動コミット: "
COMMIT_MESSAGE = "DayShirube: Save chat changes"


def _git(cwd: Path, *args: str, git_dir: Path | None = None, allowed=(0,), hooks="/dev/null",
         data: bytes | None = None, index: Path | None = None):
    # 呼び出し元の Git 環境が、別リポジトリや index を指すことを防ぐ。
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    if index is not None:
        env["GIT_INDEX_FILE"] = str(index)
    command = ["git", "-C", str(cwd), "--literal-pathspecs", "-c", f"core.hooksPath={hooks}"]
    if git_dir is not None:
        command += [f"--git-dir={git_dir}", f"--work-tree={cwd}"]
    # data を渡すと入出力をバイト列のまま扱う（改行コードを変えない）。
    result = subprocess.run([*command, *args], env=env, text=data is None, input=data, capture_output=True, timeout=60)
    if result.returncode not in allowed:
        error = result.stderr if data is None else result.stderr.decode(errors="replace")
        raise ValueError(error.strip() or "Git の処理に失敗しました")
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


SNAPSHOT_LIMIT = 5 * 1024 * 1024


def direct_start(cwd: Path) -> tuple[str, str, set[str], dict[str, str]]:
    """開始時のブランチ・コミット・変更中のファイルと、変更中のファイルの中身の控えを返す。"""
    status = _status(cwd)
    snapshots = {}
    for name, code in status.items():
        path = cwd / name
        # 未ステージの変更だけのファイルは、終了時に「控え → 今」の差分だけを取り出せる。
        if code == " M" and path.is_file() and not path.is_symlink() and path.stat().st_size <= SNAPSHOT_LIMIT:
            snapshots[name] = _git(cwd, "hash-object", "-w", "--", name).stdout.strip()
    return (_git(cwd, "symbolic-ref", "HEAD").stdout.strip(),
            _git(cwd, "rev-parse", "HEAD").stdout.strip(), set(status), snapshots)


def _check_git_operation(git_dir: Path) -> None:
    if any((git_dir / name).exists() for name in ("MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-apply", "rebase-merge", "sequencer")):
        raise ValueError("マージや履歴の操作が途中です")


def _merge_own_changes(cwd: Path, ours: str, base: str, theirs: str) -> str | None:
    """HEAD の版（ours）に、開始時の控え（base）から今（theirs）までの差分だけを当てた blob を返す。"""
    with tempfile.TemporaryDirectory(prefix="dayshirube-merge-") as temp:
        paths = []
        for label, digest in (("ours", ours), ("base", base), ("theirs", theirs)):
            path = Path(temp) / label
            path.write_bytes(_git(cwd, "cat-file", "blob", digest, data=b"").stdout)
            paths.append(str(path))
        merged = _git(cwd, "merge-file", "-p", *paths, data=b"", allowed=range(0, 128))
    if merged.returncode:
        return None   # 前からの変更と同じ行（または隣の行）を書き換えた
    return _git(cwd, "hash-object", "-w", "--no-filters", "--stdin", data=merged.stdout).stdout.decode().strip()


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
    branch, head, dirty, *rest = baseline   # 旧形式（控え無し）の開始状態も受け付ける
    snapshots = rest[0] if rest else {}
    if _git(cwd, "symbolic-ref", "HEAD").stdout.strip() != branch:
        raise ValueError("作業中にブランチが変わりました")
    committed = _git(cwd, "diff", "--name-only", "-z", head, "HEAD", "--", *files).stdout.split("\0")
    status = _status(cwd)

    def conflict(name):
        if name in committed or name in overlap:
            return True
        if name in dirty:   # 開始前からの変更は、控えがあり未ステージのままなら今回の差分だけを取り出す
            return name not in snapshots or files[name] is None or status.get(name) != " M"
        return status.get(name, "") not in (" M", " D", "??")

    conflicts = [name for name in files if conflict(name)]
    if conflicts:
        raise ValueError("会話の開始前からの変更、または並行作業の変更を含むファイルがあります。 " + "、".join(conflicts))
    _check_git_operation(Path(_git(cwd, "rev-parse", "--absolute-git-dir").stdout.strip()))

    current = _git(cwd, "rev-parse", "HEAD").stdout.strip()
    tracked = {}
    for row in _git(cwd, "ls-tree", "-z", current, "--", *files).stdout.split("\0"):
        if row:
            info, name = row.split("\t", 1)
            mode, _kind, digest = info.split()
            tracked[name] = (mode, digest)
    entries, mixed = [], []
    for name, digest in files.items():
        path = cwd / name
        if digest is None:
            if path.exists() or path.is_symlink():
                raise ValueError("コミット直前に対象のファイルまたは内容が変わりました")
            entries.append(f"0 {'0' * len(current)}\t{name}")
            continue
        if path.is_symlink() or not path.is_file() or tracked.get(name, ("100644",))[0] not in ("100644", "100755"):
            raise ValueError("自動コミット対象のファイル形式を確認できません")
        # 確かめた中身そのものを Git に書き、その blob をコミットする（あとから変わっても混ざらない）。
        blob = _git(cwd, "hash-object", "-w", "--", name).stdout.strip()
        if blob != digest:
            raise ValueError("コミット直前に対象のファイルまたは内容が変わりました")
        mode = tracked.get(name, ("100755" if os.name != "nt" and os.access(path, os.X_OK) else "100644",))[0]
        if name in dirty:
            blob = _merge_own_changes(cwd, tracked[name][1], snapshots[name], blob)
            if blob is None:
                mixed.append(name)
                continue
            if blob == tracked[name][1]:
                continue   # このファイルに今回の変更は無い
        entries.append(f"{mode} {blob}\t{name}")
    if mixed:
        raise ValueError("会話の開始前からの変更と同じ箇所を書き換えたファイルがあります。 " + "、".join(mixed))
    if not entries:
        return ""
    info = ("\0".join(entries) + "\0").encode()
    with tempfile.TemporaryDirectory(prefix="dayshirube-commit-") as temp:
        index = Path(temp) / "index"
        _git(cwd, "read-tree", current, index=index)
        _git(cwd, "update-index", "-z", "--index-info", data=info, index=index)
        tree = _git(cwd, "write-tree", index=index).stdout.strip()
    commit = _git(cwd, "commit-tree", tree, "-p", current, "-m", COMMIT_MESSAGE).stdout.strip()
    # 作業中にブランチが進んでいたら書き換えない。
    _git(cwd, "update-ref", "-m", COMMIT_MESSAGE, branch, commit, current)
    try:
        # 本体の index もコミットした中身に合わせる。ほかのファイルと前からの変更は未ステージのまま残る。
        _git(cwd, "update-index", "-z", "--index-info", data=info)
    except ValueError as exc:
        raise ValueError(f"{commit[:7]} にコミットしましたが index を更新できませんでした（git status で確認してください）: {exc}") from exc
    return _git(cwd, "rev-parse", "--short", commit).stdout.strip()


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
        _git(cwd, "commit", "-m", "DayShirube: Save verified chat changes", git_dir=git_dir)
    except (ValueError, OSError, subprocess.SubprocessError):
        _git(cwd, "read-tree", "HEAD", git_dir=git_dir)
        raise
    return _git(cwd, "rev-parse", "--short", "HEAD", git_dir=git_dir).stdout.strip()
