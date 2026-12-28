"""Read-only comparison of bundled packs with a supplied distribution."""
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

from contained_paths import child
import pack_release_inventory as inventory
import pack_lint
import pack_publish
import pack_publish_review
import packs

ID = "bookkeeping"
PREFIX = f"packs/{ID}/"
IMPACTS = ("fix", "feature", "breaking")
# Ship host code only for the reviewed built-ins. The candidate cannot opt itself in.
HOST_MODULES = frozenset({
    "ai-sessions", "attendance", "browser", "cloud-costs", "document-organizer", "documents",
    "engineer", "english", "learning", "passwords", "pm", "reading-log", "slide-deck",
    "travel-planner", "trend-watch", "wardrobe",
})
FIELDS = ("permissions", "optional_permissions", "network", "sharing", "skills", "screens", "routes", "features", "kind", "skills_scope")
VERSION = re.compile(r"(?:0|[1-9][0-9]{0,8})(?:\.(?:0|[1-9][0-9]{0,8})){2}")


def _digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _version(value: str) -> tuple[int, ...]:
    if not isinstance(value, str) or not VERSION.fullmatch(value):
        raise ValueError("invalid version")
    return tuple(map(int, value.split(".")))


def _pack_version(value):
    if re.fullmatch(r"[1-9][0-9]{0,8}", str(value)):
        return (int(value),)
    return _version(value)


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
    if not isinstance(manifest, dict) or manifest.get("id") != root.name:
        raise ValueError("wrong or missing pack")
    _pack_version(manifest.get("version"))
    if manifest.get("kind", "pack") not in ("pack", "feature", "skin"):
        raise ValueError("invalid kind")
    for field in ("permissions", "optional_permissions", "network", "skills", "routes", "features", "scripts", "styles"):
        values = manifest.get(field, [])
        if not isinstance(values, list) or not all(isinstance(x, str) for x in values):
            raise ValueError("invalid manifest list")
    if not all(packs.ID_RE.fullmatch(fid) for fid in manifest.get("features", [])):
        raise ValueError("invalid feature")
    screens = manifest.get("screens", [])
    if not isinstance(screens, list) or not all(isinstance(s, dict) and isinstance(s.get("route"), str)
                                                for s in screens):
        raise ValueError("invalid screens")
    return {"manifest": manifest, "files": files, "version": str(manifest["version"]),
            "sha256": _digest(json.dumps(files, sort_keys=True, separators=(",", ":")).encode())}


class LegacyMismatch(ValueError):
    """The local release tag could not establish the pre-index baseline."""


LEGACY_ERROR = "基準不明。旧版の作成記録・同梱内容と、開発元の同じ版のローカルタグを照合できません"


def _distribution(root, *, assembled=False, app=None):
    if isinstance(root, inventory.Distribution):
        return root
    dist = inventory.Distribution(root, assembled=assembled)
    version = _version(dist.version)
    if dist.hashes is None:
        if assembled or app is None or version > (1, 11, 1):
            raise ValueError("missing release digests")
        try:
            dist.verify_legacy(app)
        except (ValueError, OSError, subprocess.CalledProcessError, RecursionError) as exc:
            raise LegacyMismatch(LEGACY_ERROR) from exc
    return dist


def _static_checks(root: Path, snap: dict, report: dict) -> None:
    errors, review = report["errors"], report["review"]
    pack = packs._record(root, True, False, set(), check_updates=False)
    if (packs.check_problem(pack) or (root.name == ID and not pack.get("screens"))
            or len({s["route"] for s in pack["screens"]}) != len(pack["screens"])):
        errors.append("パックの定義・アイコン・画面ファイルを確認してください")
        return
    if pack["kind"] == "skin":
        import theme
        _, problems, warnings = theme.load(root / "theme.yaml")
        if problems:
            errors.append("theme.yaml の配色・定義を確認してください")
        if warnings:
            review.append("着せ替えの読みやすさを確認してください")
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
        # Official packs may ship host modules. They are scanned as text, never imported.
        if name == "server.py" and root.name in HOST_MODULES:
            review.append("本体で動く server.py の処理を確認してください")
            continue
        if root.name == "engineer" and name == "data/jira.yaml":
            template = yaml.safe_load((root / name).read_bytes())
            if (isinstance(template, dict) and set(template) == {"settings", "tickets"}
                    and template["tickets"] == [] and template["settings"].get("projects") == []
                    and template["settings"].get("browse_url") == ""):
                review.append("空のチケット雛形 data/jira.yaml を確認してください")
                continue
        if (path.parts[0] in pack_publish.TOP_LEVEL_LOCAL or path.suffix in pack_publish.LOCAL_SUFFIXES
                or any(p.startswith(".") or p in pack_publish.LOCAL_DIRS for p in path.parts)
                or name.endswith("~")):
            errors.append(f"配布対象にローカル用のファイルがあります {name}")
    network = snap["manifest"].get("network", [])
    # packs.frame_file supplies the official reader with an empty index even before its first issue.
    generated = ("editions/index.js",) if root.name == "trend-watch" else ()
    checks = pack_publish_review.inspect(root, list(snap["files"]), dict(pack, network=network),
                                         generated_scripts=generated, bundled=True)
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
    report["changed_fields"] = []
    for field in FIELDS:
        if origin.get(field) != candidate.get(field):
            report["changed_fields"].append(field)
            review.append(f"定義の変更を確認してください {field}")
    if any(p in {"rules.md", "harness.yaml"} or p.startswith("skills/") for p in paths):
        review.append("AI への指示が変わりました")
    previous, current = _pack_version(old["version"]), _pack_version(new["version"])
    if len(previous) != len(current):
        errors.append("整数版と3桁の版の切り替えは個別に確認してください")
        return
    if current <= previous:
        errors.append("同じ版の中身が変わっています" if current == previous else "公開済みの版より古い番号です")
    payload = paths - {"CHANGELOG.md", "pack.yaml"}
    fields_changed = dict(origin, version=None) != dict(candidate, version=None)
    if not payload and not fields_changed:
        errors.append("版と履歴以外に配布内容の変更がありません")
        report.update(comparison="metadata_only", suggested_version=old["version"])
        return
    old_routes = {s["route"] for s in origin.get("screens", [])} | set(origin.get("routes", []))
    new_routes = {s["route"] for s in candidate.get("screens", [])} | set(candidate.get("routes", []))
    reason = "指定された影響区分"
    if old_routes - new_routes or set(origin.get("features", [])) - set(candidate.get("features", [])):
        impact = "breaking"
        reason = "既存画面・機能の廃止または識別子の変更"
    elif (new_routes - old_routes or set(candidate.get("features", [])) - set(origin.get("features", []))) and impact != "breaking":
        impact = "feature"
        reason = "新しい画面・機能の追加"
    elif not impact and not fields_changed and all(p == "README.md" or p.startswith("docs/") for p in payload):
        impact = "fix"
        reason = "同梱資料のみの変更"
    if not impact and len(previous) == 1:
        report.update(suggested_version=str(previous[0] + 1), reason="既存の整数版を一つ進める")
    if not impact:
        errors.append("互換性を確認し、--impact で修正・機能追加・非互換変更のいずれかを指定してください")
        return
    if len(previous) == 1:
        suggested = (previous[0] + 1,)
    else:
        major, minor, patch = previous
        suggested = {"fix": (major, minor, patch + 1), "feature": (major, minor + 1, 0),
                     "breaking": (major + 1, 0, 0)}[impact]
    report.update(impact=impact, reason=reason, suggested_version=".".join(map(str, suggested)))
    if impact == "breaking":
        review.append("非互換変更の移行策を確認してください")
    if current > previous and current != suggested:
        errors.append("変更の影響と版案が一致しません")


def check(app: Path, previous: Path | None = None, *, first_release=False, impact=None,
          rehearse=False, built=None, pid=ID, files=None) -> dict:
    report = {"pack": pid, "channel": "bundled", "comparison": "unknown", "errors": [], "review": [],
              "suggested_version": None, "runtime_tests": "not_run", "publishable": False}
    errors = report["errors"]
    stage = "本体の配布対象・定義・版番号を確認できません"
    try:
        with tempfile.TemporaryDirectory(prefix="pack-check-") as tmp:
            if not packs.ID_RE.fullmatch(pid):
                raise ValueError("invalid id")
            root = Path(tmp) / pid
            names = files if files is not None else inventory.sources(app, pid).get(pid, [])
            snap = _snapshot(child(app, f"packs/{pid}"), names, root)
            report["features"] = snap["manifest"].get("features", [])
            report["kind"] = snap["manifest"].get("kind", "pack")
            report.update(version=snap["version"], sha256=snap["sha256"], file_count=len(snap["files"]))
            stage = "配布候補の静的検査を完了できません"
            _static_checks(root, snap, report)
            if built is not None:
                stage = "組み立て後の本体を照合できません"
                dist = _distribution(built, assembled=True)
                packaged = dist.read(pid, _snapshot)
                report["built_app_version"] = dist.version
                report["built_match"] = bool(packaged and packaged["sha256"] == snap["sha256"])
                if not report["built_match"]:
                    errors.append("組み立て後のパックが配布候補と一致しません")
            if rehearse and pid == ID and not errors:
                import bookkeeping_rehearsal
                stage = "試験用帳簿での検査を完了できません"
                result = bookkeeping_rehearsal.run(root, snap["version"])
                report["rehearsal"] = result
                report["runtime_tests"] = "failed" if result["failed"] else "passed"
                if result["failed"]:
                    errors.append(f'{result["failed"]}　{result["reason"]}')
        stage = "基準不明。前回配布物の版・一覧・ファイルの一致を確認できません"
        if previous is None:
            errors.append("基準不明。--previous に前回配布した本体の展開先を指定してください")
        else:
            dist = _distribution(previous, app=app)
            old = dist.read(pid, _snapshot)
            report["previous_app_version"] = dist.version
            if dist.verified_commit:
                report["previous_commit"] = dist.verified_commit
            if old:
                report.update(previous_version=old["version"], previous_sha256=old["sha256"])
                if first_release:
                    errors.append("前回配布物に対象パックがあるため初回扱いにできません")
                _compare(old, snap, impact, report)
            elif first_release:
                report.update(comparison="first_release", suggested_version=snap["version"])
                report["review"].append("初回同梱のため既存のパック版を維持します")
            else:
                errors.append("基準不明。指定の本体に対象パックがありません。過去の配布履歴も確認してください")
    except LegacyMismatch:
        errors.append(LEGACY_ERROR)
    except (OSError, ValueError, TypeError, AttributeError, yaml.YAMLError, subprocess.CalledProcessError, RecursionError):
        # Do not echo arbitrary content from a rejected manifest or a secret finding.
        errors.append(stage)
    report["status"] = "blocked" if errors else "review" if report["review"] else "compared"
    return report


def check_all(app, previous=None, *, built=None, impacts=None, first=(), rehearse=False):
    """Compare the union of current and prior packs. A removal must never disappear."""
    impacts = impacts or {}
    errors, reports = [], {}
    result = dict(channel="bundled", publishable=False, status="blocked", errors=errors,
                  packs=reports, changed=[], added=[], removed=[], unchanged=[], unknown=[], blocked=[])
    try:
        files = inventory.sources(app)
    except (OSError, ValueError, subprocess.CalledProcessError):
        errors.append("同梱するファイル一覧を確定できません")
        return result
    result["count"] = len(files)
    prior = assembled = None
    version_matches = True
    if previous is not None:
        try:
            prior = _distribution(previous, app=app)
            result["previous_app_version"] = prior.version
            if prior.verified_commit:
                result["previous_commit"] = prior.verified_commit
        except LegacyMismatch:
            errors.append(LEGACY_ERROR)
        except (ValueError, OSError, RecursionError):
            errors.append("基準不明。前回配布物の本体版と一覧を確認してください")
    else:
        errors.append("基準不明。--previous で前回配布物を指定してください")
    if built is not None:
        result["built_match"] = False
        try:
            assembled = _distribution(built, assembled=True)
            result["built_app_version"] = assembled.version
            if set(files) != set(assembled.files):
                errors.append("組み立て後の同梱一覧が異なります " + ", ".join(sorted(files.keys() ^ assembled.files.keys())))
            version = child(app, "VERSION")
            version_matches = not version.exists() or version.read_text(encoding="utf-8").strip() == assembled.version
            if not version_matches:
                errors.append("組み立て後の本体版が候補と異なります")
        except (ValueError, OSError, RecursionError):
            assembled = None
            errors.append("組み立て後の本体の版・一覧・ハッシュを照合できません")
    if (set(impacts) | set(first)) - files.keys():
        errors.append("指定した影響区分または初回同梱の対象に、候補にない ID があります")
    can_rehearse = built is None or (assembled is not None and version_matches and files.keys() == assembled.files.keys())
    for pid, names in files.items():
        r = reports[pid] = check(app, prior, pid=pid, files=names, built=assembled,
                                 impact=impacts.get(pid), first_release=pid in first,
                                 rehearse=rehearse and can_rehearse)
        if prior and pid not in prior.files:
            result["added"].append(pid)
        elif r["comparison"] == "unchanged":
            result["unchanged"].append(pid)
        elif r["comparison"] == "unknown":
            result["unknown"].append(pid)
        else:
            result["changed"].append(pid)
    if prior:
        for pid in sorted(prior.files.keys() - files.keys()):
            result["removed"].append(pid)
            r = reports[pid] = dict(pack=pid, comparison="removed", status="blocked", review=[],
                                    errors=["同梱からの削除です。利用者への影響と移行策を確認してください"])
            try:
                old = prior.read(pid, _snapshot)
                r.update(previous_version=old["version"], previous_sha256=old["sha256"])
            except (ValueError, OSError, TypeError, yaml.YAMLError, RecursionError):
                r["errors"].append("基準不明。削除対象の配布記録を確認できません")
    for pid, r in reports.items():
        for fid in sorted(set(r.get("features", []))):
            if reports.get(fid, {}).get("kind") != "feature":
                r["errors"].append(f"同梱機能が見つかりません {fid}")
                r["status"] = "blocked"
        if r["errors"]:
            result["blocked"].append(pid)
    if assembled:
        result["built_match"] = (set(files) == set(assembled.files)
                                 and all(reports[k].get("built_match") for k in files)
                                 and version_matches)
    if rehearse:
        from pack_release_trial import rehearse_delivery
        result["delivery_trial"] = rehearse_delivery(result)
        if result["delivery_trial"]["failed"]:
            errors.append("模擬配布先での誤配布・重複送信の検査が失敗しました")
    if not errors and not result["blocked"]:
        review = any(reports[k]["review"] for k in result["changed"] + result["added"])
        result["status"] = "review" if review else "compared"
    return result


def _print_tag(result):
    if result.get("previous_commit"):
        print(f"旧版の同梱内容をローカルタグ v{result['previous_app_version']} と照合済み（{result['previous_commit'][:12]}）")


def _print_all(result):
    _print_tag(result)
    print(f"同梱 {result.get('count', 0)} 件　変更 {len(result['changed'])}　追加 {len(result['added'])}　"
          f"削除 {len(result['removed'])}　変更なし {len(result['unchanged'])}　比較未完了 {len(result['unknown'])}")
    for error in result["errors"]:
        print("停止　" + error)
    for pid, r in result["packs"].items():
        if pid in result["unchanged"] and not r["errors"]:
            continue
        if (pid in result["unknown"] and any(e.startswith("基準不明") for e in result["errors"])
                and all(e.startswith("基準不明") for e in r["errors"])):
            continue
        label = ("削除" if pid in result["removed"] else "追加" if pid in result["added"] else
                 "変更" if pid in result["changed"] else "変更なし" if pid in result["unchanged"] else "比較未完了")
        print(f"{label}　{pid}　{r.get('previous_version', '—')} → {r.get('version', '—')}")
        if r.get("suggested_version"):
            print("  版案　" + r["suggested_version"], r.get("reason", ""))
        if r.get("changes"):
            for key, label in (("added", "追加"), ("removed", "削除"), ("modified", "変更")):
                names = r["changes"][key]
                if names:
                    print(f"  {label} {len(names)} 件　" + "、".join(names[:5]) + ("…" if len(names) > 5 else ""))
        for key, title in (("errors", "停止"), ("review", "要確認")):
            for message in r[key]:
                if title == "要確認" and pid in result["unchanged"] + result["unknown"]:
                    continue
                print(f"  {title}　{message}")
    if result.get("delivery_trial") and not result["delivery_trial"]["failed"]:
        print("試験用の配布先で差し替え・期限切れ・並行公開・応答途絶を検査しました")
    if result.get("built_match"):
        print("組み立て後の全同梱パックが一致しました")
    if ID in result["packs"] and result["packs"][ID].get("runtime_tests") == "passed":
        print("会計帳簿の模擬試験に合格しました")
    print("個別の動作確認と公開判断は別途必要です。公開は行っていません。")


def cli(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="tasks.py pack check", allow_abbrev=False)
    parser.add_argument("pack", nargs="?", help="bundled pack id or all")
    parser.add_argument("--all", action="store_true", help="compare all bundled packs")
    parser.add_argument("--release", action="store_true", required=True)
    parser.add_argument("--previous", type=Path, help="unpacked bridge directory of the preceding release")
    parser.add_argument("--first-release", action="append", nargs="?", const="", default=[], metavar="ID", help="confirm no earlier release included this pack")
    parser.add_argument("--impact", action="append", default=[], metavar="[ID=]IMPACT")
    parser.add_argument("--rehearse", action="store_true", help="exercise trusted local code with synthetic books")
    parser.add_argument("--built", type=Path, help="compare with the assembled bridge directory")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    if bool(args.pack) == args.all:
        parser.error("パック ID または --all を指定してください")
    if args.all or args.pack == "all":
        impacts = {}
        for spec in args.impact:
            pid, _, impact = spec.partition("=")
            if not packs.ID_RE.fullmatch(pid) or impact not in IMPACTS or pid in impacts:
                parser.error("影響はパックごとに --impact ID=fix|feature|breaking で指定してください")
            impacts[pid] = impact
        if not all(packs.ID_RE.fullmatch(k) for k in args.first_release):
            parser.error("初回同梱は --first-release ID で個別に指定してください")
        result = check_all(packs.APP, args.previous, built=args.built, rehearse=args.rehearse,
                           impacts=impacts, first=args.first_release)
        if args.json:
            print(json.dumps(result, ensure_ascii=False, sort_keys=True))
        else:
            _print_all(result)
        return int(result["status"] == "blocked")
    if (not packs.ID_RE.fullmatch(args.pack) or args.first_release not in ([], [""])
            or len(args.impact) > 1 or any(x not in IMPACTS for x in args.impact)):
        parser.error("パック ID と版の指定を確認してください")
    if args.rehearse and args.pack != ID:
        parser.error("模擬試験は会計帳簿のみ対応しています")
    result = check(packs.APP, args.previous, pid=args.pack, first_release=bool(args.first_release),
                   impact=next(iter(args.impact), None), rehearse=args.rehearse, built=args.built)
    label = "会計帳簿" if args.pack == ID else args.pack
    if args.json:
        print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    else:
        labels = {"unknown": "比較未完了", "first_release": "初回同梱", "changed": "内容変更",
                  "unchanged": "変更なし", "metadata_only": "版・履歴のみ"}
        print(f"{label}（本体同梱） {labels[result['comparison']]}　候補 {result.get('version', '不明')}"
              f"（{result.get('file_count', 0)} ファイル）")
        if "previous_app_version" in result:
            print(f"比較元　本体 {result['previous_app_version']}　{label} {result.get('previous_version', '同梱なし')}")
        _print_tag(result)
        for key, title in (("added", "追加"), ("removed", "削除"), ("modified", "変更")):
            for name in result.get("changes", {}).get(key, []):
                print(f"  {title}　{name}")
        if result["suggested_version"]:
            print("版案　" + result["suggested_version"], result.get("reason", ""))
        for key, title in (("errors", "停止"), ("review", "要確認")):
            for message in result[key]:
                print(f"  {title}　{message}")
        if result.get("built_match"):
            print(f"組み立て後の本体と{label}の配布内容が一致しました")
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
