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


def source(core: Path, folders) -> Path | None:
    """The DayShirube checkout whose chats may commit on their own.

    Normally the running core itself. A released app has no Git history, so there the workspace names the checkout
    with `development: true` in data/folders.yaml. Nothing is committed in a checkout that was not named.
    """
    if available(core):
        return core.resolve()
    for folder in folders:
        if folder.get("development") is True:
            path = Path(folder["path"]).expanduser().resolve()
            if available(path) and (path / "tools" / "chat_development.py").is_file():
                return path
    return None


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


def _held_file(workspace: Path, session: str | None) -> Path | None:
    if not re.fullmatch(r"[\w-][\w.-]{0,99}", session or ""):
        return None
    return workspace / ".bridge" / "chat-held" / f"{session}.json"


def load_held(workspace: Path, session: str | None) -> dict:
    """What this chat reported but could not commit: {branch, reason, files: {name: {digest, base}}}."""
    path = _held_file(workspace, session)
    try:
        held = json.loads(path.read_text(encoding="utf-8")) if path else {}
    except (OSError, ValueError):
        return {}
    return held if isinstance(held, dict) and isinstance(held.get("files"), dict) else {}


def save_held(workspace: Path, session: str | None, held: dict) -> None:
    path = _held_file(workspace, session)
    if path is None:
        return
    if not held.get("files"):
        path.unlink(missing_ok=True)
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(held, ensure_ascii=False), encoding="utf-8")
    temp.replace(path)


def clear_held(workspace: Path, session: str | None, cwd: Path, *, overlap=(), preserve=None) -> None:
    """A mixed file can still be dirty after this chat's entire contribution was committed."""
    held = load_held(workspace, session)
    if held and held.get("branch") == _git(cwd, "symbolic-ref", "HEAD").stdout.strip():
        head = _git(cwd, "rev-parse", "HEAD").stdout.strip()
        preserve = preserve or {}
        remaining = {n: r for n, r in held["files"].items() if n not in overlap and n not in preserve}
        held["files"] = {**_retryable(cwd, head, _status(cwd), remaining), **preserve}
        save_held(workspace, session, held)


def direct_guidance(held: dict, carried: dict) -> str:
    """The standing instructions, plus what the previous turn left uncommitted."""
    if not carried:
        return DIRECT_GUIDANCE
    return DIRECT_GUIDANCE + "\n\n" + carried_guidance(held, carried)


def carried_guidance(held: dict, carried: dict) -> str:
    return (f"前回の自動コミットは保留になりました（{held.get('reason', '')}）。"
            "次のファイルは前回の報告から変わらず、この会話の差分を取り出せます。"
            "git diff で自分の変更だけであることを確かめ、必要なファイルがそろった機能単位で、今回編集していなくても JSON に含めてください: "
            + json.dumps(sorted(carried), ensure_ascii=False))


def _blobs(cwd: Path, commit: str, names) -> dict[str, tuple[str, str]]:
    """{name: (mode, blob)} of the files in a commit."""
    out = {}
    if names:
        for row in _git(cwd, "ls-tree", "-z", commit, "--", *names).stdout.split("\0"):
            if row:
                info, name = row.split("\t", 1)
                mode, _kind, digest = info.split()
                out[name] = (mode, digest)
    return out


def _digest(cwd: Path, name: str) -> str | None:
    path = cwd / name
    if path.is_symlink() or not path.is_file():
        return None
    return _git(cwd, "hash-object", "-w", "--", name).stdout.strip()


def _retryable(cwd: Path, head: str, status: dict, files: dict, snapshots=None) -> dict:
    """Only offer unchanged work with a nonempty, separable delta against the current HEAD."""
    kept = {}
    tracked = _blobs(cwd, head, list(files))
    for name, row in files.items():
        code = status.get(name)
        if code not in (" M", " D", "??") or not isinstance(row, dict) or not {"base", "digest"} <= row.keys():
            continue
        base, digest = row["base"], row["digest"]
        original = tracked.get(name, ("", None))[1]
        if code == " D":
            path = cwd / name
            if not original or base != original or digest is not None or path.exists() or path.is_symlink():
                continue
        else:
            if not digest or digest == base or digest == original:
                continue
            actual = snapshots[name] if snapshots is not None and name in snapshots else _digest(cwd, name)
            if actual != digest:
                continue
            if code == "??":
                if base is not None or original is not None:
                    continue
            elif not base or not original:
                continue
            elif base != original:
                # A previous attempt may have edited a pre-existing change or already committed its own lines.
                if not isinstance(base, str) or not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", base):
                    continue
                if _git(cwd, "cat-file", "-e", base, allowed=(0, 1, 128)).returncode:
                    continue
                if _merge_own_changes(cwd, original, base, digest) in (None, original):
                    continue
        kept[name] = row
    return kept


def _carry(cwd: Path, held: dict, branch: str, head: str, status: dict, dirty: set, snapshots: dict) -> dict:
    if held.get("branch") != branch:
        return {}
    carried = {}
    for name, row in _retryable(cwd, head, status, held["files"], snapshots).items():
        base = row["base"]
        if status[name] == " M":
            snapshots[name] = base
        else:
            dirty.discard(name)
        carried[name] = base
    return carried


def direct_start(cwd: Path, held: dict | None = None) -> tuple[str, str, set[str], dict[str, str], dict[str, str | None]]:
    """開始時のブランチ・コミット・変更中のファイルと、変更中のファイルの中身の控えを返す。
    held (load_held) is what this chat could not commit last time; what is still intact counts as its own again."""
    status = _status(cwd)
    snapshots = {}
    for name, code in status.items():
        path = cwd / name
        # 未ステージの変更だけのファイルは、終了時に「控え → 今」の差分だけを取り出せる。
        if code == " M" and path.is_file() and not path.is_symlink() and path.stat().st_size <= SNAPSHOT_LIMIT:
            snapshots[name] = _git(cwd, "hash-object", "-w", "--", name).stdout.strip()
    branch, head, dirty = _git(cwd, "symbolic-ref", "HEAD").stdout.strip(), _git(cwd, "rev-parse", "HEAD").stdout.strip(), set(status)
    carried = _carry(cwd, held, branch, head, status, dirty, snapshots) if held else {}
    return branch, head, dirty, snapshots, carried


def _check_git_operation(git_dir: Path) -> None:
    if any((git_dir / name).exists() for name in ("MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-apply", "rebase-merge", "sequencer")):
        raise ValueError("マージや履歴の操作が途中です")


def _merge_own_changes(cwd: Path, ours: str, base: str, theirs: str) -> str | None:
    """HEAD の版（ours）に、開始時の控え（base）から今（theirs）までの差分だけを当てた blob を返す。"""
    if ours == base:
        return theirs
    if theirs == base or ours == theirs:
        return ours
    with tempfile.TemporaryDirectory(prefix="dayshirube-merge-") as temp:
        paths = []
        for label, digest in (("ours", ours), ("base", base), ("theirs", theirs)):
            path = Path(temp) / label
            content = _git(cwd, "cat-file", "blob", digest, data=b"").stdout
            if b"\0" in content:
                # A mixed binary cannot be split safely. Don't abort processing other pending files.
                return None
            path.write_bytes(content)
            paths.append(str(path))
        merged = _git(cwd, "merge-file", "-p", *paths, data=b"", allowed=range(0, 128))
    if merged.returncode:
        return None   # 前からの変更と同じ行（または隣の行）を書き換えた
    return _git(cwd, "hash-object", "-w", "--no-filters", "--stdin", data=merged.stdout).stdout.decode().strip()


def _reported(cwd: Path, events: list[dict], stopped: bool, exit_code: int) -> dict[str, str | None]:
    """The files the reply reported for this commit ({} when it reported none)."""
    line = _reply_line(events, stopped, exit_code)
    if not line.startswith(DIRECT_PREFIX):
        return {}
    files = json.loads(line[len(DIRECT_PREFIX):])
    if not isinstance(files, dict) or not files or len(files) > 200:
        raise ValueError("コミット対象のファイル一覧を確認できません")
    for name, digest in files.items():
        path = Path(name)
        if (path.is_absolute() or path.as_posix() != name or any(part in ("..", ".git") for part in path.parts)
                or not path.parts or "\0" in name or (cwd / path).resolve() != cwd / path
                or (digest is not None and (not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", digest)))):
            raise ValueError("コミット対象のパスまたはハッシュを確認できません")
    return files


def hold(cwd: Path, baseline, events: list[dict], reason: str, *, stopped: bool, exit_code: int,
         overlap=(), previous=None) -> dict:
    """Keep independent pending work, never restoring rejected rows from an older attempt."""
    files = _reported(cwd, events, stopped, exit_code)
    branch, head, dirty, snapshots, carried = baseline
    if _git(cwd, "symbolic-ref", "HEAD").stdout.strip() != branch:
        raise ValueError("作業中にブランチが変わりました")
    rows = {}
    if previous and previous.get("branch") == branch:
        rows = {n: r for n, r in previous["files"].items() if n in carried and n not in files}
    tracked = _blobs(cwd, head, list(files))
    for name, digest in files.items():
        if name in dirty and (name not in snapshots or digest is None):
            continue
        base = snapshots[name] if name in dirty else tracked.get(name, ("", None))[1]
        rows[name] = {"digest": digest, "base": base}
    current = _git(cwd, "rev-parse", "HEAD").stdout.strip()
    excluded = set(overlap)
    if rows and head != current:
        excluded.update(_git(cwd, "diff", "--name-only", "-z", head, current, "--", *rows).stdout.split("\0"))
    candidates = {n: r for n, r in rows.items() if n not in excluded}
    kept = _retryable(cwd, current, _status(cwd), candidates)
    return {"branch": branch, "reason": reason, "files": kept}


def finish_direct(cwd: Path, baseline, events: list[dict], *, stopped: bool, exit_code: int, overlap=()) -> str:
    files = _reported(cwd, events, stopped, exit_code)
    if not files:
        return ""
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
    tracked = _blobs(cwd, current, files)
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
