"""Read-only comparison of bundled bookkeeping with a supplied distribution."""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile
import unicodedata

import yaml

from contained_paths import check_tree, child, linked
import pack_lint
import pack_publish
import pack_publish_review
import packs

ID = "bookkeeping"
PREFIX = f"packs/{ID}/"
IMPACTS = ("fix", "feature", "breaking")
FIELDS = ("permissions", "optional_permissions", "network", "sharing", "skills", "screens")
VERSION = re.compile(r"(?:0|[1-9][0-9]{0,8})(?:\.(?:0|[1-9][0-9]{0,8})){2}")


def _digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _version(value: str) -> tuple[int, ...]:
    if not isinstance(value, str) or not VERSION.fullmatch(value):
        raise ValueError("invalid version")
    return tuple(map(int, value.split(".")))


def _source_paths(app: Path) -> list[str]:
    # Mirror release._tracked, restricted to the pack. Never consult the active workspace.
    command = ["git", "-C", str(app), "ls-files", "-z", "--cached", "--others",
               "--exclude-standard", "--", PREFIX]
    result = subprocess.run(command, capture_output=True, check=True)
    paths = []
    for name in set(result.stdout.decode().split("\0")) - {""}:
        if not name.startswith(PREFIX):
            raise ValueError("unexpected git path")
        if child(app, name).exists():
            paths.append(name[len(PREFIX):])
    return sorted(paths)


def _snapshot(root: Path, names: list[str], dest: Path | None = None) -> dict:
    """Hash exactly the bytes copied to the isolated static checker."""
    files, normalized, manifest = {}, set(), None
    for name in names:
        path = child(root, name)
        key = unicodedata.normalize("NFC", name).casefold()
        if key in normalized or "\\" in name or Path(name).as_posix() != name or not path.is_file():
            raise ValueError("invalid or colliding file")
        normalized.add(key)
        data = path.read_bytes()
        files[name] = [_digest(data), len(data), path.stat().st_mode & 0o111]
        if dest is not None:
            target = child(dest, name)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        if name == "pack.yaml":
            manifest = yaml.safe_load(data)
    if not isinstance(manifest, dict) or manifest.get("id") != ID:
        raise ValueError("wrong or missing pack")
    _version(manifest.get("version"))
    for field in ("permissions", "optional_permissions", "network", "skills"):
        values = manifest.get(field, [])
        if not isinstance(values, list) or not all(isinstance(x, str) for x in values):
            raise ValueError("invalid manifest list")
    screens = manifest.get("screens", [])
    if not isinstance(screens, list) or not all(isinstance(s, dict) and isinstance(s.get("route"), str)
                                                for s in screens):
        raise ValueError("invalid screens")
    return {"manifest": manifest, "files": files, "version": manifest["version"],
            "sha256": _digest(json.dumps(files, sort_keys=True, separators=(",", ":")).encode())}


def _previous(root: Path, *, assembled=False) -> tuple[str, dict | None]:
    """The caller selects a trusted unpacked release, not a repository revision."""
    if linked(root):
        raise ValueError("linked release")
    version = child(root, "VERSION").read_text(encoding="utf-8").strip()
    _version(version)
    build = json.loads(child(root, "BUILD.json").read_bytes())
    listing = child(root, "MANIFEST.txt").read_text(encoding="utf-8").splitlines()
    if (not isinstance(build, dict) or build.get("version") != version or "VERSION" not in listing
            or not any(n.startswith("packs/") and n.endswith("/pack.yaml") for n in listing)):
        raise ValueError("incomplete release")
    names = sorted(n[len(PREFIX):] for n in listing if n.startswith(PREFIX))
    folder = child(root, PREFIX)
    hashes_file = child(root, "HASHES.json")
    if not hashes_file.exists() and "HASHES.json" not in listing:
        # A pre-digest release can only supply evidence of absence.
        if names or folder.exists():
            raise ValueError("missing release digests")
        return version, None
    hashes = json.loads(hashes_file.read_bytes())
    if (not isinstance(hashes, dict) or hashes.get("VERSION") != _digest(child(root, "VERSION").read_bytes())
            or sorted(k[len(PREFIX):] for k in hashes if k.startswith(PREFIX)) != names):
        raise ValueError("release file lists differ")
    if not names and not folder.exists():
        return version, None
    if assembled:
        check_tree(folder)
        actual = sorted(p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file())
        if actual != names:
            raise ValueError("unlisted or missing file in assembled pack")
    old = _snapshot(folder, names)
    if any(hashes[PREFIX + n] != old["files"][n][0] for n in names):
        raise ValueError("modified release")
    return version, old


def _static_checks(root: Path, snap: dict, report: dict) -> None:
    errors, review = report["errors"], report["review"]
    pack = packs._record(root, True, False, set(), check_updates=False)
    if (packs.check_problem(pack) or not pack.get("screens")
            or len({s["route"] for s in pack["screens"]}) != len(pack["screens"])):
        errors.append("会計帳簿の定義・アイコン・画面ファイルを確認してください")
        return
    history = pack["history"]
    current = [h for h in history if h["version"] == snap["version"]]
    if len(current) != 1 or current[0] != history[0] or not current[0]["notes"]:
        errors.append("CHANGELOG.md の先頭に現在の版と変更内容を一度だけ記載してください")
    else:
        try:
            datetime.date.fromisoformat(current[0]["date"])
        except ValueError:
            errors.append("CHANGELOG.md の現在の版に正しい日付が必要です")
    for name in snap["files"]:
        path = Path(name.lower())
        if (path.parts[0] in pack_publish.TOP_LEVEL_LOCAL or path.suffix in pack_publish.LOCAL_SUFFIXES
                or any(p.startswith(".") or p in pack_publish.LOCAL_DIRS for p in path.parts)
                or name.endswith("~")):
            errors.append(f"配布対象にローカル用のファイルがあります {name}")
    network = snap["manifest"].get("network", [])
    checks = pack_publish_review.inspect(root, list(snap["files"]), dict(pack, network=network))
    for name, line, issue in checks["findings"]:
        errors.append(f"{name}:{line or '-'} {issue}")
    for name in checks["unchecked"]:
        review.append(f"内容の目視確認が必要です {name}")
    for item in pack_lint.ai_findings(root, network):
        target = errors if item["level"] == "error" else review
        target.append(f'{item["file"]}:{item["line"]} {item["what"]}')


def _compare(old: dict, new: dict, impact: str | None, report: dict) -> None:
    before, after = old["files"], new["files"]
    errors, review = report["errors"], report["review"]
    changes = report["changes"] = {
        "added": sorted(after.keys() - before.keys()),
        "removed": sorted(before.keys() - after.keys()),
        "modified": sorted(k for k in before.keys() & after.keys() if before[k] != after[k]),
    }
    paths = set().union(*changes.values())
    if not paths:
        report.update(comparison="unchanged", suggested_version=old["version"])
        return
    report["comparison"] = "changed"
    origin, candidate = old["manifest"], new["manifest"]
    for field in FIELDS:
        if origin.get(field) != candidate.get(field):
            review.append(f"定義の変更を確認してください {field}")
    if any(p in {"rules.md", "harness.yaml"} or p.endswith("/SKILL.md") for p in paths):
        review.append("AI への指示が変わりました")
    previous, current = _version(old["version"]), _version(new["version"])
    if current <= previous:
        errors.append("同じ版の中身が変わっています" if current == previous else "公開済みの版より古い番号です")
    payload = paths - {"CHANGELOG.md", "pack.yaml"}
    fields_changed = dict(origin, version=None) != dict(candidate, version=None)
    if not payload and not fields_changed:
        errors.append("版と履歴以外に配布内容の変更がありません")
        report.update(comparison="metadata_only", suggested_version=old["version"])
        return
    old_routes = {s["route"] for s in origin.get("screens", [])}
    new_routes = {s["route"] for s in candidate.get("screens", [])}
    reason = "指定された影響区分"
    if old_routes - new_routes:
        impact = "breaking"
        reason = "既存画面の廃止または識別子の変更"
    elif new_routes - old_routes and impact != "breaking":
        impact = "feature"
        reason = "新しい画面の追加"
    elif not impact and not fields_changed and all(p == "README.md" or p.startswith("docs/") for p in payload):
        impact = "fix"
        reason = "同梱資料のみの変更"
    if not impact:
        errors.append("互換性を確認し、--impact で修正・機能追加・非互換変更のいずれかを指定してください")
        return
    major, minor, patch = previous
    suggested = {"fix": (major, minor, patch + 1), "feature": (major, minor + 1, 0),
                 "breaking": (major + 1, 0, 0)}[impact]
    report.update(impact=impact, reason=reason, suggested_version=".".join(map(str, suggested)))
    if impact == "breaking":
        review.append("非互換変更の移行策を確認してください")
    if current > previous and current != suggested:
        errors.append("変更の影響と版案が一致しません")


def check(app: Path, previous: Path | None = None, *, first_release=False, impact=None,
          rehearse=False, built: Path | None = None) -> dict:
    report = {"pack": ID, "channel": "bundled", "comparison": "unknown", "errors": [], "review": [],
              "suggested_version": None, "runtime_tests": "not_run", "publishable": False}
    errors = report["errors"]
    stage = "本体の配布対象・定義・版番号を確認できません"
    try:
        with tempfile.TemporaryDirectory(prefix="pack-check-") as tmp:
            root = Path(tmp) / ID
            snap = _snapshot(child(app, PREFIX), _source_paths(app), root)
            report.update(version=snap["version"], sha256=snap["sha256"], file_count=len(snap["files"]))
            stage = "配布候補の静的検査を完了できません"
            _static_checks(root, snap, report)
            if built is not None:
                stage = "組み立て後の本体を照合できません"
                built_version, packaged = _previous(built, assembled=True)
                report["built_app_version"] = built_version
                report["built_match"] = bool(packaged and packaged["sha256"] == snap["sha256"])
                if not report["built_match"]:
                    errors.append("組み立て後の会計帳簿が配布候補と一致しません")
            if rehearse and not errors:
                import bookkeeping_rehearsal
                stage = "試験用帳簿での検査を完了できません"
                result = bookkeeping_rehearsal.run(root, snap["version"])
                report["rehearsal"] = result
                report["runtime_tests"] = "failed" if result["failed"] else "passed"
                if result["failed"]:
                    errors.append(f'{result["failed"]}　{result["reason"]}')
                else:
                    report["review"].append("旧形式の締め済み月は移行を停止します。記録の維持を確認しました")
        stage = "基準不明。前回配布物の版・一覧・ファイルの一致を確認できません"
        if previous is None:
            errors.append("基準不明。--previous に前回配布した本体の展開先を指定してください")
        else:
            version, old = _previous(previous)
            report["previous_app_version"] = version
            if old:
                report.update(previous_version=old["version"], previous_sha256=old["sha256"])
                if first_release:
                    errors.append("前回配布物に会計帳簿があるため初回扱いにできません")
                _compare(old, snap, impact, report)
            elif first_release:
                report.update(comparison="first_release", suggested_version=snap["version"])
                report["review"].append("初回同梱のため既存のパック版を維持します")
            else:
                errors.append("基準不明。指定の本体に会計帳簿がありません。過去の配布履歴も確認してください")
    except (OSError, ValueError, yaml.YAMLError, subprocess.CalledProcessError, RecursionError):
        # Do not echo arbitrary content from a rejected manifest or a secret finding.
        errors.append(stage)
    report["status"] = "blocked" if errors else "review" if report["review"] else "compared"
    return report


def cli(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="tasks.py pack check", allow_abbrev=False)
    parser.add_argument("pack", choices=[ID])
    parser.add_argument("--release", action="store_true", required=True)
    parser.add_argument("--previous", type=Path, help="unpacked bridge directory of the preceding release")
    parser.add_argument("--first-release", action="store_true", help="confirm no earlier release included this pack")
    parser.add_argument("--impact", choices=IMPACTS)
    parser.add_argument("--rehearse", action="store_true", help="exercise trusted local code with synthetic books")
    parser.add_argument("--built", type=Path, help="compare with the assembled bridge directory")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    result = check(packs.APP, args.previous, first_release=args.first_release, impact=args.impact,
                   rehearse=args.rehearse, built=args.built)
    if args.json:
        print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    else:
        labels = {"unknown": "比較未完了", "first_release": "初回同梱", "changed": "内容変更",
                  "unchanged": "変更なし", "metadata_only": "版・履歴のみ"}
        print(f"会計帳簿（本体同梱） {labels[result['comparison']]}　候補 {result.get('version', '不明')}"
              f"（{result.get('file_count', 0)} ファイル）")
        if "previous_app_version" in result:
            print(f"比較元　本体 {result['previous_app_version']}　会計帳簿 {result.get('previous_version', '同梱なし')}")
        for key, title in (("added", "追加"), ("removed", "削除"), ("modified", "変更")):
            for name in result.get("changes", {}).get(key, []):
                print(f"  {title}　{name}")
        if result["suggested_version"]:
            print("版案　" + result["suggested_version"], result.get("reason", ""))
        for key, title in (("errors", "停止"), ("review", "要確認")):
            for message in result[key]:
                print(f"  {title}　{message}")
        if result.get("built_match"):
            print("組み立て後の本体と会計帳簿の配布内容が一致しました")
        for item in result.get("rehearsal", {}).get("passed", []):
            print(f"  合格　{item}")
        if result["runtime_tests"] == "passed":
            r = result["rehearsal"]
            print(f"架空の帳簿で復元　確定 {r['approved']} 件、経費 {r['expense']:,} 円、承認待ち {r['pending']} 件、"
                  f"証憑 {r['receipts']} 点。模擬承認後 {r['after_approval']:,} 円")
        elif result["runtime_tests"] == "not_run":
            print("動作・更新・復元は未検査です。")
        print("公開の可否は判定していません。")
    return 1 if result["errors"] else 0
