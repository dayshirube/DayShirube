"""照合済みの配布候補を GitHub の専用作業ブランチに送る。"""
from __future__ import annotations

from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

import packs
from pack_publish_approval import verified_files


@dataclass(frozen=True)
class Repository:
    id: str
    name: str
    default_branch: str


def _run(argv: list[str], message: str, *, data: bytes | None = None, env: dict | None = None) -> bytes:
    try:
        result = subprocess.run(argv, input=data, capture_output=True, timeout=120, env=env)
    except subprocess.TimeoutExpired:
        raise ValueError(message + "（時間切れ）") from None
    if result.returncode:
        raise ValueError(message)
    return result.stdout


def _github_json(args: list[str], message: str) -> dict:
    env = dict(os.environ, GH_PROMPT_DISABLED="1", GH_HOST="github.com")
    response = _run(["gh", *args], message, env=env)
    try:
        raw = json.loads(response)
    except ValueError:
        raise ValueError(message) from None
    if not isinstance(raw, dict):
        raise ValueError(message)
    return raw


def _repository(repository: str, visibility: str, *, write: bool = True) -> Repository:
    fields = "id,nameWithOwner,visibility,defaultBranchRef,isEmpty,isArchived,viewerPermission"
    meta = _github_json(["repo", "view", f"https://github.com/{repository}", "--json", fields],
                        "GitHub の送り先を確認できません。gh のログインとリポジトリへのアクセスを確認してください")
    if str(meta.get("nameWithOwner", "")).lower() != repository or not meta.get("id"):
        raise ValueError("GitHub が返したリポジトリが承認した送り先と一致しません")
    if str(meta.get("visibility", "")).lower() != visibility:
        raise ValueError("GitHub 上の公開範囲が承認した公開範囲と一致しません")
    if write and (meta.get("isArchived") is not False or meta.get("viewerPermission") not in {"ADMIN", "MAINTAIN", "WRITE"}):
        raise ValueError("GitHub の送り先に書き込める状態と権限を確認できません")
    branch = meta.get("defaultBranchRef")
    if meta.get("isEmpty") is not False or not isinstance(branch, dict) or not branch.get("name"):
        raise ValueError("GitHub のリポジトリに既定ブランチがありません。初期コミットのあるリポジトリを指定してください")
    return Repository(meta["id"], meta["nameWithOwner"], branch["name"])


def _identity() -> tuple[str, str]:
    user = _github_json(["api", "--hostname", "github.com", "user"], "GitHub のログイン利用者を確認できません")
    login, number = str(user.get("login", "")), str(user.get("id", ""))
    if not re.fullmatch(r"[a-zA-Z0-9-]+", login) or not re.fullmatch(r"[0-9]+", number):
        raise ValueError("GitHub のログイン利用者を確認できません")
    return login, f"{number}+{login}@users.noreply.github.com"


def _remote_url(repository: Repository) -> str:
    return f"https://github.com/{repository.name}.git"


class Git:
    def __init__(self, root: Path):
        self.root = root
        # ユーザー設定の URL 書き換え・フィルター・push 設定を持ち込まない。
        self.env = {k: v for k, v in os.environ.items() if not k.upper().startswith("GIT_")}
        self.env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_TERMINAL_PROMPT="0", GH_PROMPT_DISABLED="1")

    def run(self, *args: str, data: bytes | None = None, message: str = "一時 Git リポジトリでコミットを作成・照合できません") -> bytes:
        config = ["-c", "http.followRedirects=false", "-c", "credential.https://github.com.helper=!gh auth git-credential"]
        return _run(["git", "-C", str(self.root), *config, *args], message, data=data, env=self.env)

    def remote_head(self, url: str, ref: str) -> bytes:
        output = self.run("ls-remote", "--refs", "--", url, ref, message="送信先の作業ブランチを確認できません")
        for line in output.splitlines():
            oid, _, name = line.partition(b"\t")
            if name == os.fsencode(ref):
                return oid
        return b""


def _blobs(git: Git, snapshot: Path, prefix: bytes) -> dict[bytes, bytes]:
    return {
        prefix + os.fsencode(path.relative_to(snapshot).as_posix()): git.run("hash-object", "-w", "--no-filters", "--", str(path)).strip()
        for path in sorted(snapshot.rglob("*")) if path.is_file()
    }


def _check_files(git: Git, commit: str, prefix: bytes, expected: dict[bytes, bytes]) -> None:
    path = os.fsdecode(prefix.rstrip(b"/"))
    tree = git.run("ls-tree", "-rz", "--full-tree", commit, "--", path).split(b"\0")
    found = {name: metadata for metadata, name in (line.split(b"\t", 1) for line in tree if line)}
    if found != {name: b"100644 blob " + oid for name, oid in expected.items()}:
        raise ValueError("コミットの配布ファイルが照合済みの候補と一致しません")


def _check_commit(git: Git, commit: str, parent: str, prefix: bytes, expected: dict[bytes, bytes],
                  extra: dict[bytes, bytes] | None = None) -> None:
    _check_files(git, commit, prefix, expected)
    changed = git.run("diff-tree", "-r", "--no-renames", "--name-only", "-z", parent, commit).split(b"\0")
    if any(name != prefix.rstrip(b"/") and not name.startswith(prefix) and name not in (extra or {}) for name in changed if name):
        raise ValueError("コミットに対象パックの外の変更が含まれています")
    for name, oid in (extra or {}).items():   # files outside the pack that the proposal adds on purpose (developers/<id>.json)
        if git.run("rev-parse", f"{commit}:{os.fsdecode(name)}").strip() != oid:
            raise ValueError("コミットのファイルが照合済みの内容と一致しません")


def _commit(git: Git, parent: str, prefix: bytes, blobs: dict[bytes, bytes], title: str,
            extra: dict[bytes, bytes] | None = None) -> str:
    git.run("read-tree", parent)
    directory = os.fsdecode(prefix.rstrip(b"/"))
    previous = git.run("ls-files", "-z", "--", directory).split(b"\0")
    entries = [b"0 " + b"0" * 40 + b"\t" + name + b"\0" for name in previous if name]
    entries.extend(b"100644 " + oid + b"\t" + name + b"\0" for name, oid in {**blobs, **(extra or {})}.items())
    git.run("update-index", "-z", "--index-info", data=b"".join(entries))
    tree = git.run("write-tree").strip().decode("ascii")
    login, email = _identity()
    return git.run("-c", f"user.name={login}", "-c", f"user.email={email}",
                   "commit-tree", tree, "-p", parent, "-m", title).strip().decode("ascii")


def send(git: Git, snapshot: Path, pack_id: str, candidate_id: str, sha256: str, *, base_url: str, base_branch: str,
         push_url: str, extra_files: dict[str, bytes] | None = None, before_push=None) -> dict:
    """Commit the verified pack on top of base_branch of base_url and push it to dayshirube/publish/<candidate> on push_url.
    The same candidate reuses an already pushed commit. git must be an empty bare repository.
    before_push() runs right before anything is sent, to re-check the destination."""
    branch = f"dayshirube/publish/{candidate_id}"
    ref, base = f"refs/heads/{branch}", f"refs/heads/{base_branch}"
    if ref == base:
        raise ValueError("送信先の作業ブランチが既定ブランチと重なっています")
    prefix = f"packs/{pack_id}/".encode("ascii")
    title = f"Publish DayShirube pack {candidate_id}\n\nSHA-256: {sha256}"
    git.run("init", "--bare", "--template=")
    git.run("check-ref-format", base, message="GitHub から返された既定ブランチ名が使えません")
    existing = git.remote_head(push_url, ref)
    git.run("fetch", "--no-tags", "--depth=2", "--", *((push_url, ref) if existing else (base_url, base)),
            message="GitHub から送信先の履歴を取得できません")
    fetched = git.run("rev-parse", "FETCH_HEAD").strip().decode("ascii")
    blobs = _blobs(git, snapshot, prefix)
    extra = {os.fsencode(name): git.run("hash-object", "-w", "--stdin", "--no-filters", data=body).strip()
             for name, body in (extra_files or {}).items()}
    if existing:
        if (fetched.encode("ascii") != existing
                or git.run("log", "-1", "--format=%B", fetched).strip() != title.encode("ascii")):
            raise ValueError("同じ名前の作業ブランチが既にあり、今回の候補のコミットと一致しません")
        parent = git.run("rev-parse", f"{fetched}^").strip().decode("ascii")
        commit = fetched
    else:
        parent = fetched
        commit = _commit(git, parent, prefix, blobs, title, extra)
    _check_commit(git, commit, parent, prefix, blobs, extra)
    if before_push:
        before_push()
    if not existing:
        git.run("push", f"--force-with-lease={ref}:", "--", push_url, f"{commit}:{ref}",
                message="GitHub への送信結果を確認できません。同じ候補で再実行すると作業ブランチを照合します")
    if git.remote_head(push_url, ref) != commit.encode("ascii"):
        raise ValueError("GitHub の作業ブランチを送信したコミットと照合できません")
    return {"branch": branch, "commit": commit, "reused": bool(existing)}


def submit(ws: Path, pack_id: str, candidate_id: str, repository: str, visibility: str) -> dict:
    with verified_files(ws, pack_id, candidate_id, repository, visibility) as (snapshot, approval):
        repository = approval["destination"]["repository"]
        remote = _repository(repository, visibility)
        url = _remote_url(remote)
        with tempfile.TemporaryDirectory(prefix="dayshirube-pack-git-") as temp:
            def unchanged():
                if _repository(repository, visibility) != remote:
                    raise ValueError("手続き中に GitHub の送り先または既定ブランチが変わりました")
            sent = send(Git(Path(temp)), snapshot, pack_id, candidate_id, approval["sha256"],
                        base_url=url, base_branch=remote.default_branch, push_url=url, before_push=unchanged)
    return {**sent, "repository": remote.name, "sha256": approval["sha256"]}


def cli(ws: Path, pack_id: str, candidate_id: str, repository: str, visibility: str) -> int:
    try:
        result = submit(ws, pack_id, candidate_id, repository, visibility)
    except (OSError, ValueError) as ex:
        print(f"GitHub への送信を完了できません: {ex}", file=sys.stderr)
        return 1
    message = "送信済みのコミットを照合しました" if result["reused"] else "作業ブランチに送信しました"
    print(f"{message}（{result['repository']}・{result['branch']}）")
    print(f"コミット: https://github.com/{result['repository']}/commit/{result['commit']}")
    return 0


def catalog_entry(ws: Path, pack_id: str, candidate_id: str, repository: str, visibility: str) -> dict:
    if visibility != "public":
        raise ValueError("配布一覧の項目には公開リポジトリ（--visibility public）を指定してください")
    with verified_files(ws, pack_id, candidate_id, repository, visibility) as (snapshot, approval):
        repository = approval["destination"]["repository"]
        remote = _repository(repository, visibility, write=False)
        url = _remote_url(remote)
        base = f"refs/heads/{remote.default_branch}"
        prefix = f"packs/{pack_id}/".encode("ascii")
        with tempfile.TemporaryDirectory(prefix="dayshirube-pack-catalog-") as temp:
            git = Git(Path(temp))
            git.run("init", "--bare", "--template=")
            git.run("check-ref-format", base, message="GitHub から返された既定ブランチ名が使えません")
            git.run("fetch", "--no-tags", "--depth=1", "--", url, base, message="GitHub から公開済みの版を取得できません")
            commit = git.run("rev-parse", "FETCH_HEAD").strip().decode("ascii")
            _check_files(git, commit, prefix, _blobs(git, snapshot, prefix))
            if _repository(repository, visibility, write=False) != remote or git.remote_head(url, base) != commit.encode("ascii"):
                raise ValueError("公開リポジトリか既定ブランチが手続き中に変わりました。項目の生成をやり直してください")

        record = packs.list_packs_in(snapshot, ws)
        if problem := packs.check_problem(record):
            raise ValueError(problem)
        entry = {key: record[key] for key in ("id", "name", "description", "version", "author", "author_id", "author_icon", "icon", "permissions")}
        entry.update(source=f"https://github.com/{remote.name}/tree/{commit}/packs/{pack_id}",
                     ref=commit, sha256=approval["sha256"])
        return entry


def catalog_cli(ws: Path, pack_id: str, candidate_id: str, repository: str, visibility: str) -> int:
    try:
        entry = catalog_entry(ws, pack_id, candidate_id, repository, visibility)
    except (OSError, ValueError) as ex:
        print(f"配布一覧の項目を作れません: {ex}", file=sys.stderr)
        return 1
    print(json.dumps(entry, ensure_ascii=False, indent=2))
    return 0
