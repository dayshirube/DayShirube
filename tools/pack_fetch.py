"""Download one pack folder from a public GitHub repository without Git.

1. Ask the GitHub API for the file list of that folder only, then read each file from
   raw.githubusercontent.com and compare it with the blob ID in the list.
2. If the API refuses (60 anonymous requests per hour per address) or a file cannot be read,
   stream the repository archive and keep only that folder.

The caller still compares the folder with the SHA-256 in the signed catalog.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import hashlib
from http.client import HTTPException
import json
from pathlib import Path
import shutil
import tarfile
import urllib.error
import urllib.parse
import urllib.request
import zlib

from contained_paths import child

TIMEOUT = 20
WORKERS = 8
MAX_REQUESTS = 300                    # above this, one archive is lighter than a request per file
MAX_LISTING = 8 * 1024 * 1024
REGULAR = {"100644": False, "100755": True}   # Git mode -> executable
_NETWORK = (OSError, HTTPException)


class FetchError(ValueError):
    """The folder could not be read without Git (private, missing, or unreachable)."""


class _Retry(Exception):
    """This route did not work; try the archive."""


def _open(url: str):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "DayShirube-pack-catalog"}),
                                  timeout=TIMEOUT)


def _missing() -> FetchError:
    return FetchError("GitHub に見つかりません（場所が違うか、非公開のリポジトリです）")


def _write(dest: Path, name: str, body: bytes, executable: bool) -> None:
    if any(part.lower() in {"", ".", "..", ".git"} for part in name.split("/")):
        raise ValueError("配布パックに無効なファイル名が含まれています")
    path = child(dest, name)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("xb") as stream:
        stream.write(body)
    if executable:
        path.chmod(path.stat().st_mode | 0o111)


def _listing(owner: str, repo: str, rev: str, sub: str) -> list[dict]:
    spec = urllib.parse.quote(f"{rev}:{sub}" if sub else rev, safe="")
    try:
        with _open(f"https://api.github.com/repos/{owner}/{repo}/git/trees/{spec}?recursive=1") as r:
            body = r.read(MAX_LISTING + 1)
        data = json.loads(body) if len(body) <= MAX_LISTING else {}
    except urllib.error.HTTPError as ex:
        if ex.code == 404:
            raise _missing() from ex
        raise _Retry from ex
    except (*_NETWORK, ValueError) as ex:
        raise _Retry from ex
    rows = data.get("tree") if isinstance(data, dict) else None
    if not isinstance(rows, list) or data.get("truncated"):
        raise _Retry
    files = [row for row in rows if row.get("type") != "tree"]
    if any(row.get("type") != "blob" or row.get("mode") not in REGULAR for row in files):
        raise ValueError("配布パックに通常のファイル以外が含まれています")
    if len(files) > MAX_REQUESTS:
        raise _Retry
    return files


def _blob(url: str, row: dict) -> bytes:
    for _ in range(2):   # a dropped connection gets one more try
        try:
            with _open(url) as r:
                body = r.read(row["size"] + 1)
        except _NETWORK:
            continue
        if hashlib.sha1(b"blob %d\0" % len(body) + body, usedforsecurity=False).hexdigest() == row["sha"]:
            return body
    raise _Retry


def _by_file(owner: str, repo: str, rev: str, sub: str, dest: Path) -> None:
    files = _listing(owner, repo, rev, sub)
    base = f"https://raw.githubusercontent.com/{owner}/{repo}/{rev}/" + (urllib.parse.quote(sub) + "/" if sub else "")
    pool = ThreadPoolExecutor(WORKERS)
    try:
        bodies = pool.map(lambda row: _blob(base + urllib.parse.quote(row["path"]), row), files)
        for row, body in zip(files, bodies):
            _write(dest, row["path"], body, REGULAR[row["mode"]])
    finally:
        pool.shutdown(cancel_futures=True)


def _by_archive(owner: str, repo: str, rev: str, sub: str, dest: Path) -> None:
    prefix = sub + "/" if sub else ""
    found = False
    try:
        with _open(f"https://codeload.github.com/{owner}/{repo}/tar.gz/{rev}") as r, \
                tarfile.open(fileobj=r, mode="r|gz") as archive:
            for item in archive:
                name = item.name.partition("/")[2]   # drop the "<repo>-<commit>" folder
                if item.isdir() or not name.startswith(prefix):
                    continue
                if not item.isreg():
                    raise ValueError("配布パックに通常のファイル以外が含まれています")
                _write(dest, name[len(prefix):], archive.extractfile(item).read(), bool(item.mode & 0o100))
                found = True
    except urllib.error.HTTPError as ex:
        if ex.code == 404:
            raise _missing() from ex
        raise FetchError(f"GitHub から取得できませんでした（{ex.code}）。時間をおいてやり直してください") from ex
    except (*_NETWORK, tarfile.TarError, EOFError, zlib.error) as ex:
        raise FetchError("GitHub から取得できませんでした。ネットの接続を確かめてください") from ex
    if not found:
        raise _missing()


def download(owner: str, repo: str, sub: str, ref: str, dest: Path) -> None:
    """Write the files of `sub` ("" for the whole repository) at commit `ref` ("" for the default branch) to `dest`."""
    rev = ref or "HEAD"
    try:
        dest.mkdir(parents=True)
        try:
            _by_file(owner, repo, rev, sub, dest)
        except _Retry:
            shutil.rmtree(dest)
            dest.mkdir()
            _by_archive(owner, repo, rev, sub, dest)
    except BaseException:
        shutil.rmtree(dest, ignore_errors=True)
        raise
