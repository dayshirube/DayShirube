"""本人が確認した配布候補を、送り先と結び付けてローカルで照合する。"""
from __future__ import annotations

from contextlib import contextmanager
import hashlib
import json
from pathlib import Path
import re
import shutil
import sys
import tempfile

import packs
from pack_publish import REPORT, candidate_path, publish_root


APPROVAL = "approval.json"
REPOSITORY = re.compile(r"[a-zA-Z0-9-]+/[a-zA-Z0-9_.-]+")
SHA256 = re.compile(r"[0-9a-f]{64}")


def _destination(repository: str, visibility: str) -> dict[str, str]:
    if not REPOSITORY.fullmatch(repository) or repository.split("/")[1] in {".", ".."}:
        raise ValueError("送り先は GitHub の OWNER/REPO の形で指定してください")
    if visibility not in {"private", "public"}:
        raise ValueError("公開範囲は private か public を指定してください")
    return {"repository": repository.lower(), "visibility": visibility}


def _read_record(path: Path, description: str) -> tuple[dict, bytes]:
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"{description}がありません")
    body = path.read_bytes()
    try:
        record = json.loads(body)
    except ValueError:
        raise ValueError(f"{description}を読み取れません") from None
    if not isinstance(record, dict):
        raise ValueError(f"{description}を読み取れません")
    return record, body


def _reviewed(candidate: Path, candidate_id: str) -> tuple[dict, str]:
    report, body = _read_record(candidate.parent / REPORT, "保存済みの公開プレビュー")
    if (report.get("id") != candidate_id or not SHA256.fullmatch(str(report.get("sha256", "")))
            or not isinstance(report.get("file_hashes"), dict) or "pack.yaml" not in report["file_hashes"]):
        raise ValueError("公開プレビューに候補の照合情報がありません。プレビューからやり直してください")
    return report, hashlib.sha256(body).hexdigest()


def _regular_files(folder: Path) -> set[str]:
    names = set()
    for entry in folder.rglob("*"):
        relative = entry.relative_to(folder)
        if entry.is_symlink() or not (entry.is_file() or entry.is_dir()):
            raise ValueError(f"配布候補に通常のファイル・フォルダ以外があります（{relative}）")
        if entry.is_file():
            names.add(str(relative))
    return names


@contextmanager
def _verified_copy(candidate: Path, report: dict):
    expected = report["file_hashes"]
    if _regular_files(candidate) != expected.keys():
        raise ValueError("プレビュー後に配布ファイルが追加または削除されています。プレビューからやり直してください")
    with tempfile.TemporaryDirectory(prefix="dayshirube-pack-verified-") as temp:
        snapshot = Path(temp) / candidate.name
        shutil.copytree(candidate, snapshot, symlinks=True, copy_function=shutil.copyfile)
        if (_regular_files(snapshot) != expected.keys() or packs.file_hashes(snapshot) != expected
                or packs.tree_hash(snapshot) != report["sha256"]):
            raise ValueError("配布ファイルがプレビュー時の内容と一致しません。プレビューからやり直してください")
        yield snapshot


def _save_approval(path: Path, approval: dict) -> None:
    temp = None
    try:
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as stream:
            temp = Path(stream.name)
            json.dump(approval, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
        temp.replace(path)
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def approve(ws: Path, pack_id: str, candidate_id: str, repository: str, visibility: str) -> dict:
    destination = _destination(repository, visibility)
    candidate = candidate_path(publish_root(ws), pack_id, candidate_id)
    report, preview_digest = _reviewed(candidate, candidate_id)
    approval = {"id": candidate_id, "destination": destination, "preview_sha256": preview_digest, "sha256": report["sha256"]}
    # 承認した時点でファイルとプレビューが一致していることを確かめてから、記録を差し替える。
    with _verified_copy(candidate, report):
        if _reviewed(candidate, candidate_id)[1] != preview_digest:
            raise ValueError("確認中にプレビューの記録が変更されました。プレビューからやり直してください")
        _save_approval(candidate.parent / APPROVAL, approval)
    return approval


@contextmanager
def verified_files(ws: Path, pack_id: str, candidate_id: str, repository: str, visibility: str):
    """送り出し側は、この呼び出しの内側で、照合した一時コピーだけを使う。"""
    destination = _destination(repository, visibility)
    candidate = candidate_path(publish_root(ws), pack_id, candidate_id)
    approval_path = candidate.parent / APPROVAL
    approval, approved_body = _read_record(approval_path, "この候補の承認記録")
    if approval.get("id") != candidate_id or approval.get("destination") != destination:
        raise ValueError("承認した候補・送り先・公開範囲と一致しません")
    report, preview_digest = _reviewed(candidate, candidate_id)
    if approval.get("preview_sha256") != preview_digest or approval.get("sha256") != report["sha256"]:
        raise ValueError("承認後にプレビューの記録が変更されています。プレビューからやり直してください")
    with _verified_copy(candidate, report) as snapshot:
        if _read_record(approval_path, "この候補の承認記録")[1] != approved_body:
            raise ValueError("照合中に承認記録が更新されました。送り先を確認してやり直してください")
        if _reviewed(candidate, candidate_id)[1] != preview_digest:
            raise ValueError("照合中にプレビューの記録が変更されました。プレビューからやり直してください")
        yield snapshot, approval


def cli(ws: Path, pack_id: str, candidate_id: str, repository: str, visibility: str, *, approving: bool) -> int:
    try:
        if approving:
            result = approve(ws, pack_id, candidate_id, repository, visibility)
            message = "承認を記録しました"
        else:
            with verified_files(ws, pack_id, candidate_id, repository, visibility) as (_, result):
                message = "承認した配布ファイルを照合しました"
    except (OSError, ValueError) as ex:
        print(f"配布候補を確認できません: {ex}", file=sys.stderr)
        return 1
    print(f"{message}（候補 {result['id']}、送り先 {result['destination']['repository']}、公開範囲 {visibility}）")
    print(f"SHA-256: {result['sha256']}")
    return 0
