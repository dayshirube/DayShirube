"""ワークスペースのパックから、配布前に手元で確認する候補を作る。"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import shutil
import sys
import tempfile

import yaml

from contained_paths import child, linked, check_tree
import packs
import pack_publish_review


LOCAL_DIRS = {"__pycache__", "node_modules"}
LOCAL_SUFFIXES = {".pyc", ".pyo", ".log", ".tmp", ".bak", ".pem", ".key", ".p12", ".pfx"}
TOP_LEVEL_LOCAL = {"data", "server.py"}
REPORT = "preview.json"


def publish_root(ws: Path) -> Path:
    out = child(ws.resolve(), ".bridge/pack-publish")
    if out.resolve() != out:
        raise ValueError("配布候補の保存先にシンボリックリンクは使えません")
    return out


def _candidate_pattern(pack_id: str) -> re.Pattern:
    if not packs.ID_RE.fullmatch(pack_id):
        raise ValueError("パック ID は英小文字・数字・ハイフンで指定してください")
    return re.compile(re.escape(pack_id) + r"-[a-z0-9_]+")


def candidate_path(out: Path, pack_id: str, candidate_id: str) -> Path:
    if not _candidate_pattern(pack_id).fullmatch(candidate_id):
        raise ValueError("同じパックの配布候補 ID を指定してください")
    candidate = packs.pack_path(child(out, candidate_id), pack_id)
    if not candidate.is_dir() or candidate.resolve() != candidate:
        raise ValueError(f"配布候補を読めません（{candidate_id}）")
    return candidate


def _copy_candidate(source: Path, candidate: Path) -> tuple[list[str], list[str]]:
    included, excluded = [], []

    def copy_folder(folder: Path) -> None:
        for entry in sorted(folder.iterdir()):
            relative = entry.relative_to(source)
            name = entry.name.lower()
            if (name.startswith(".") or name.endswith("~") or entry.suffix.lower() in LOCAL_SUFFIXES
                    or name in LOCAL_DIRS or (folder == source and name in TOP_LEVEL_LOCAL)):
                excluded.append(relative.as_posix())
            elif linked(entry):
                raise ValueError(f"配布候補にシンボリックリンクを含められません: {relative}")
            elif entry.is_dir():
                copy_folder(entry)
            elif entry.is_file():
                dest = child(candidate, relative)
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(entry, dest)
                included.append(relative.as_posix())
            else:
                raise ValueError(f"配布候補に通常のファイル以外を含められません: {relative}")

    copy_folder(source)
    return sorted(included), sorted(excluded)


def _comparison(out: Path, pack_id: str, requested: str | None, files: dict, pack: dict, ws: Path) -> dict | None:
    if requested is None:
        names = _candidate_pattern(pack_id)
        available = [folder for folder in out.iterdir() if names.fullmatch(folder.name)
                     and not linked(folder) and not linked(folder / REPORT) and (folder / REPORT).is_file()]
        latest = max(available, key=lambda folder: ((folder / REPORT).stat().st_mtime_ns, folder.name), default=None)
        if latest is None:
            return None
        requested = latest.name
    baseline = candidate_path(out, pack_id, requested)
    marker = baseline.parent / REPORT
    check_tree(baseline)
    if linked(marker) or not (baseline / "pack.yaml").is_file():
        raise ValueError(f"比較元の配布候補を読めません（{requested}）")
    before = packs.file_hashes(baseline)
    if marker.is_file():
        saved = json.loads(marker.read_text(encoding="utf-8"))
        if not isinstance(saved, dict) or saved.get("file_hashes") != before:
            raise ValueError(f"比較元の配布候補が作成後に変更されています（{requested}）")
    previous = packs.list_packs_in(baseline, ws)
    if problem := packs.check_problem(previous):
        raise ValueError(f"比較元の定義を確認できません（{requested}）: {problem}")
    return {"id": requested, "version": previous["version"], **packs.file_changes(before, files),
            "permissions": packs.file_changes(dict.fromkeys(previous["permissions"], ""), dict.fromkeys(pack["permissions"], "")),
            "network": packs.file_changes(dict.fromkeys(previous["network"], ""), dict.fromkeys(pack["network"], ""))}


def preview(ws: Path, pack_id: str, compare: str | None = None) -> dict:
    if not packs.ID_RE.fullmatch(pack_id):
        raise ValueError("パック ID は英小文字・数字・ハイフンで指定してください")
    ws = ws.resolve()
    source = packs.pack_path(packs.local_root(ws), pack_id)
    if not source.is_dir() or source.resolve() != source:
        raise ValueError(f"ワークスペースの packs/{pack_id} に実フォルダがありません")
    import pack_fork
    based = pack_fork.based_on(pack_fork._manifest(source))
    if (based and based["mode"] == "code") or pack_id in (packs._state(ws).get("forks") or {}):
        raise ValueError("自分用のコード派生は配布候補にできません")

    out = publish_root(ws)
    out.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=".pending-", dir=out))
    try:
        finished = child(out, pack_id + "-" + staging.name.removeprefix(".pending-"))
        if finished.exists():
            raise FileExistsError(finished)
        candidate = packs.pack_path(staging, pack_id)
        included, excluded = _copy_candidate(source, candidate)
        if "pack.yaml" not in included:
            raise ValueError("pack.yaml がありません")
        fields = pack_fork._manifest(candidate)
        based = pack_fork.based_on(fields)
        if based and based["mode"] == "code":
            raise ValueError("自分用のコード派生は配布候補にできません")
        if based and based["mode"] == "remix":
            import pack_remix
            fields = pack_remix.publish_fields(ws, source, fields)
            (candidate / "pack.yaml").write_text(yaml.safe_dump(fields, allow_unicode=True, sort_keys=False), encoding="utf-8")
            based = pack_fork.based_on(fields)
        elif based and based["source"] == "local":
            parent = pack_fork._manifest(pack_fork.parent_dir(source, based, feature_values=fields.get("kind") == "customization"))
            catalog = parent.get("source_catalog")
            if not catalog:
                raise ValueError(f"ワークスペースのパック {based['id']} をもとにした派生は配れません。tasks.py pack detach {pack_id} で切り離してから出してください")
            fields["based_on"].update(source="catalog", catalog=catalog)
            based = pack_fork.based_on(fields)
            (candidate / "pack.yaml").write_text(yaml.safe_dump(fields, allow_unicode=True, sort_keys=False), encoding="utf-8")
        if based and based["source"] == "catalog" and not pack_fork.catalog_address(based["catalog"], portable=True):
            raise ValueError("配布する派生の元には HTTPS のカタログを指定してください")
        if fields.get("source_catalog"):
            raise ValueError("受け取ったパックは、もとにして新しく作ってください")
        if based and based["mode"] != "remix":   # 元の作者が派生の公開を許しているか（pack.yaml の sharing。tools/pack_lineage.py）
            import pack_lineage
            parent_dir = pack_fork.parent_dir(source, based, ws=ws, feature_values=fields.get("kind") == "customization")
            parent = pack_fork._manifest(parent_dir)
            pack_lineage.check_publish(parent, based["source"] == "official" or pack_lineage.official_catalog(parent),
                                       str(parent.get("name") or based["id"]))
        record = packs.list_packs_in(candidate, ws)
        problem = packs.check_problem(record)
        if problem:
            raise ValueError(problem)
        if record.get("kind") == "skin" and record.get("theme_warnings"):   # 配る着せ替えは、見やすさの警告も直してから（tools/theme.py）
            raise ValueError("公開前点検（着せ替え）: " + "／".join(record["theme_warnings"]))
        if not record["version"].strip():
            raise ValueError("pack.yaml の version を指定してください")
        sha256 = packs.tree_hash(candidate)
        file_hashes = packs.file_hashes(candidate)
        review = pack_publish_review.inspect(candidate, included, record)
        try:
            changes = _comparison(out, pack_id, compare, file_hashes, record, ws)
        except (OSError, ValueError) as ex:
            if compare is not None:
                raise
            changes = {"error": str(ex)}
        report = {"id": finished.name, "sha256": sha256, "file_hashes": file_hashes, "review": review, "comparison": changes}
        (staging / REPORT).write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        staging.rename(finished)
    except BaseException:
        shutil.rmtree(staging, ignore_errors=True)
        raise
    record["dir"] = str(finished / pack_id)
    return {**report, "path": finished / pack_id, "files": included, "excluded": excluded, "pack": record}


def _print_paths(heading: str, paths: list[str]) -> None:
    if paths:
        print(heading)
        for path in paths:
            print("  " + json.dumps(path.replace("\\", "/") if sys.platform == "win32" else path, ensure_ascii=False))


def _print_comparison(changes: dict | None) -> None:
    if changes is None:
        print("差分: 比較できる前回の候補はありません")
        return
    if "error" in changes:
        print(f"差分: {changes['error']}")
        return
    print(f"差分（比較元 {changes['id']}・版 {changes['version']}）")
    if not any(changes[key] for key in ("added", "removed", "changed")):
        print("  配布ファイルの変更なし")
    for key, label in (("added", "追加"), ("removed", "削除"), ("changed", "変更")):
        _print_paths(label, changes[key])
    for key, label in (("permissions", "権限"), ("network", "通信先")):
        for direction, title in (("added", "追加"), ("removed", "削除")):
            _print_paths(f"{label}の{title}", changes[key][direction])


def _print_review(review: dict) -> None:
    print("公開前点検")
    print("  定義・画面ファイル・アイコン・版を点検済み")
    for path, line, message in review["findings"]:
        location = f"{path}:{line}" if line is not None else path
        print(f"  要確認 {json.dumps(location, ensure_ascii=False)} {message}")
    if not review["findings"]:
        print("  自動点検の検出項目なし")
    _print_paths("スキル・ルール（内容を確認）", review["ai_files"])
    _print_paths("出典・ライセンスの記載箇所", review["source_files"] + [f"{p}:{n}" for p, n in review["source_lines"]])
    _print_paths("素材（出典・再配布条件を確認）", review["assets"])
    _print_paths("本文を自動点検できなかったファイル", review["unchecked"])
    print("  個人情報、秘密、出典と再配布条件は候補を開いて確認してください。")


def cli(ws: Path, argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="tasks.py pack publish")
    parser.add_argument("id", help="ワークスペースで作成したパックの ID")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--preview", action="store_true", help="配布候補を手元で点検する")
    mode.add_argument("--approve", metavar="候補ID", help="確認した候補と送り先の承認を手元に記録する")
    mode.add_argument("--verify", metavar="候補ID", help="承認済み候補を送り先と照合する")
    mode.add_argument("--submit", metavar="候補ID", help="承認済み候補を GitHub の作業ブランチに送る")
    mode.add_argument("--catalog-entry", metavar="候補ID", help="公開済みの候補から配布一覧の1項目を作る")
    parser.add_argument("--compare", metavar="候補ID", help="比較元を指定する（省略時は直近の候補）")
    parser.add_argument("--to", metavar="OWNER/REPO", help="GitHub の送り先")
    parser.add_argument("--visibility", choices=("private", "public"), help="承認する公開範囲")
    args = parser.parse_args(argv)
    if not args.preview:
        if args.compare is not None or not args.to or not args.visibility:
            parser.error("--to と --visibility を指定してください。--compare は --preview 専用です。")
        if args.submit is not None:
            import pack_publish_github
            return pack_publish_github.cli(ws, args.id, args.submit, args.to, args.visibility)
        if args.catalog_entry is not None:
            import pack_publish_github
            return pack_publish_github.catalog_cli(ws, args.id, args.catalog_entry, args.to, args.visibility)
        import pack_publish_approval
        approving = args.approve is not None
        candidate_id = args.approve if approving else args.verify
        return pack_publish_approval.cli(ws, args.id, candidate_id, args.to, args.visibility, approving=approving)
    if args.to is not None or args.visibility is not None:
        parser.error("--to と --visibility は --preview 以外で指定してください。")

    try:
        result = preview(ws, args.id, args.compare)
    except (OSError, ValueError) as ex:
        print(f"配布候補を作成できません: {ex}", file=sys.stderr)
        return 1

    pack = result["pack"]
    print(f"{pack['name']}（{pack['id']}） {pack['version']}")
    print(f"候補 ID: {result['id']}")
    print(f"配布候補: {result['path']}")
    print(f"SHA-256: {result['sha256']}")
    print(f"作者: {pack['author'] or '未設定'}")
    print("申告している権限: " + ("、".join(pack["permissions"]) or "なし"))
    print("通信先: " + ("、".join(pack["network"]) or "なし"))
    _print_paths("配布ファイル", result["files"])
    _print_paths("候補に含めなかったファイル・フォルダ", result["excluded"])
    _print_comparison(result["comparison"])
    _print_review(result["review"])
    return 0
