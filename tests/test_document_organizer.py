"""資料整理の候補・確認・復元を、一時フォルダの原本で試す。"""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from document_organizer import Organizer, review_token
from organizer_files import digest, inspect
import organizer_layout


class DocumentOrganizerTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.ws = self.base / "workspace"
        (self.ws / "data/docs").mkdir(parents=True)
        self.root = self.base / "writing"
        self.root.mkdir()
        self.config = [{"path": str(self.root), "name": "手順書", "allow": ["fixed"],
                        "read_only": ["docs/published"], "exclude": ["vendor-files"]},
                       {"path": str(self.root / "shared"), "role": "資料"}]
        self.service = Organizer(self.ws, self.config, {"README.md", "TASKS.md", "LICENSE.txt"})
        self.key = next(f["id"] for f in self.service.folders() if f["path"] == str(self.root))
        self.original = self.write("受入手順.md", "# 受入手順\n\n旧手順を使う。\n")
        self.current = self.write("refs/稼働仕様.md", "# 現行仕様\n\n新手順を使う。\n")
        self.evidence = [{"path": "refs/稼働仕様.md", "title": "稼働仕様", "checked": date.today().isoformat()}]

    def write(self, name, text):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        return path

    def draft(self, kind="move", path=None, **spec):
        src = path or self.original
        data = {"kind": kind, "path": src.relative_to(self.root).as_posix(), "revision": digest(src), "reason": "運用手順をまとめる"}
        if kind == "move":
            data["to"] = "docs/ops/01_procedure_accept.md"
        else:
            data["sources"] = self.evidence
            if kind == "update":
                data.update(before="旧手順を使う。", after="新手順を使う。")
        return self.service.propose(self.key, {**data, **spec})

    def decision(self, row, action="apply", confirmed=True):
        return self.service.decide(self.key, row["id"], action, confirmed, review_token(row))

    def relocate(self, source, to, selection=None):
        raw = source.relative_to(self.root).as_posix()
        if selection is None:
            selection = self.service.select_layout(self.key, [raw])["selection"]
        return self.service.propose(self.key, {"kind": "relocate", "selection": selection,
            "path": raw, "to": to, "revision": digest(source), "reason": "使う場所にそろえる"})

    def test_layout_shows_comparable_paths_and_fixes_entrypoints_and_registrations(self):
        for name in ["scripts/export.py", "test_parser.py", "presets/report.toml", "src/other.py", "package.json",
                     ".gitignore", ".github/workflows/build.yml", "fixed/tool.py", "vendor-files/old.js",
                     "shared/hidden.ini", "nested/.git/config", "nested/app.js", "secrets/aws.json", "credentials.json"]:
            self.write(name, "")
        self.write("README.md", "# About")
        (self.root / "empty").mkdir()
        self.write("docs/報告/初回.md", "# 報告")
        self.write("月報.md", "# 月報")
        lib = self.service.folder(self.key)
        board = organizer_layout.inventory(lib, {"scripts": "tools"})
        rows = {r["path"]: (r["suggested"], r["category"]) for r in board["items"]}
        self.assertEqual(rows["scripts/export.py"], ("tools/export.py", "code"))
        self.assertEqual(rows["test_parser.py"], ("tests/test_parser.py", "code"))
        self.assertEqual(rows["presets/report.toml"], ("", "config"))
        self.assertEqual(rows["src/other.py"], ("src/other.py", "code"))
        self.assertEqual(rows["月報.md"], ("docs/報告/月報.md", "document"))
        fixed = {r["path"] for r in board["fixed"]}
        self.assertTrue({"README.md", "package.json", ".github/", ".gitignore", "fixed/", "nested/", "shared/", "refs/"} <= fixed)
        self.assertIn("empty", board["directories"])
        for name in ("fixed/tool.py", "package.json", "nested/app.js", "shared/hidden.ini", "secrets/aws.json",
                     "credentials.json", ".github/workflows/build.yml", "vendor-files/old.js"):
            self.assertNotIn(name, rows)
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.service.select_layout(self.key, [name])
        self.write("tools/export.py", "# a different program")
        self.assertEqual(organizer_layout.inspect_file(lib, "scripts/export.py", {"scripts": "tools"})["suggested"], "")
        docs = self.ws / "data/docs"
        (docs / "月報.md").write_text("# 月報\n")
        (docs / "tool.py").write_text("print(0)")
        lib = self.service.folder("workspace")
        self.assertEqual(organizer_layout.inventory(lib, {})["items"],
                         [{"path": "月報.md", "category": "document", "suggested": "reports/月報.md"}])
        with self.assertRaises(ValueError):
            self.service.select_layout("workspace", ["tool.py"])
        selection = self.service.select_layout("workspace", ["月報.md"])["selection"]
        row = self.service.propose("workspace", {"kind": "relocate", "path": "月報.md", "revision": digest(docs / "月報.md"),
            "selection": selection, "to": "reports/月報.md", "reason": "月報をまとめて探せる"})
        for action, path in [("apply", "reports/月報.md"), ("undo", "月報.md")]:
            self.service.decide("workspace", row["id"], action, True, review_token(row))
            self.assertTrue((docs / path).is_file())

    def test_layout_selection_limits_each_proposal_to_folder_path_and_selected_revision(self):
        code = self.write("scripts/run.py", "print('ok')\n")
        config = self.write("options.yaml", "theme: green\n")
        selection = self.service.select_layout(self.key, ["scripts/run.py"])["selection"]
        self.assertEqual(self.service.selection(self.key, selection), {"scripts/run.py": digest(code)})
        with self.assertRaisesRegex(ValueError, "別の"):
            self.service.selection("workspace", selection)
        with self.assertRaisesRegex(ValueError, "選択"):
            self.relocate(config, "src/options.yaml", selection)
        code.write_text("print('changed')\n")
        with self.assertRaisesRegex(ValueError, "版"):
            self.relocate(code, "tools/run.py", selection)
        with self.assertRaises(ValueError):
            self.service.propose(self.key, {"kind": "move", "path": "scripts/run.py", "to": "tools/run.py",
                "reason": "旧形式", "revision": digest(code)})
        self.assertEqual(self.service.rows(self.key), [])
        for target in ("src/package.json", "docs/options.yaml", "src/../options.yaml", "archive/options.yaml",
                       "src/credentials.yaml", "src/secret/options.yaml"):
            with self.subTest(target=target), self.assertRaises(ValueError):
                self.relocate(config, target)

    def editorial(self, focus, before, after, **kwargs):
        return self.draft("editorial", focus=focus, before=before, after=after,
                          headline="読者がここで迷う", **{"sources": [], **kwargs})

    def test_all_documents_prioritize_findings_and_only_detect_actual_repeated_prose(self):
        duplicate = "受付した日に記録します。"
        one = self.write("docs/fresh.md", "# 新しい手順\n\n" + duplicate * 2)
        two = self.write("docs/code.md", "# 例\n~~~sh\n" + duplicate + "\n" + duplicate + "\n~~~\n> " + duplicate * 2)
        for i in range(65):
            self.write(f"docs/entry-{i}.md", "# 配置済み\n\n新しい説明。\n")
        last = self.write("docs/zzz.md", "# 最終\n\n順番の説明。\n")
        self.editorial("structure", "順番の説明。", "結論を先に。", path=last)
        page = self.service.board(self.key, all_documents=True)
        self.assertEqual(page["items"][0]["path"], "docs/zzz.md")
        self.assertEqual(page["listed"], page["total"])
        rows = page["items"] + self.service.board(self.key, offset=60, all_documents=True)["items"]
        self.assertEqual(next(r["hint"] for r in rows if r["path"] == "docs/fresh.md"),
                         {"quote": duplicate, "line": 3, "end_line": 3})
        self.assertNotIn("hint", next(r for r in rows if r["path"] == "docs/code.md"))
        self.assertFalse({one.name, two.name} & {Path(r["path"]).name for r in self.service.board(self.key)["items"]})

    def test_editorial_siblings_can_apply_and_undo_in_either_order_with_crlf(self):
        content = "\ufeff# 公開\n\nまず準備します。まず準備します。\n\n補足の重複。\nさて開始。"
        original = content.replace("\n", "\r\n").encode()
        self.original.write_bytes(original)
        first = self.editorial("redundancy", "まず準備します。まず準備します。", "準備します。")
        second = self.editorial("redundancy", "補足の重複。\n", "")
        third = self.editorial("structure", "さて開始。", "始める前に次を確認します。\n\n1. 担当を確認。")
        self.assertEqual(first["line"], 3)
        self.assertEqual(second["line"], 5)
        for row in (third, second, first):
            self.decision(row)
        current = self.original.read_bytes().decode()
        self.assertIn("準備します。\r\n\r\n始める前に", current)
        self.assertNotIn("補足", current)
        for row in (second, third, first):
            self.decision(row, "undo")
        self.assertEqual(self.original.read_bytes(), original)

    def test_editorial_overlaps_and_outside_edits_do_not_overwrite_text(self):
        self.original.write_text("まず申請する。受理後に連絡する。")
        a = self.editorial("structure", "まず申請する。", "申請する。")
        b = self.editorial("structure", "まず申請する。受理後に連絡する。", "申請後に連絡する。")
        self.decision(a)
        with self.assertRaisesRegex(ValueError, "同じ一節"):
            self.decision(b)
        self.original.write_text(self.original.read_text() + "手書き。")
        with self.assertRaises(ValueError):
            self.decision(a, "undo")
        self.assertTrue(self.original.read_text().endswith("手書き。"))

    def test_fact_evidence_and_contradictions_point_to_exact_passages(self):
        a, b = "確認期限は翌日。", "当日中に確認する。"
        self.original.write_text("# 確認\n\n" + a + "\n\n" + b)
        with self.assertRaisesRegex(ValueError, "出典"):
            self.editorial("fact", a, "期限は当日。")
        with self.assertRaisesRegex(ValueError, "もう一方"):
            self.editorial("contradiction", a, "期限は当日。")
        with self.assertRaisesRegex(ValueError, "一か所"):
            self.editorial("contradiction", a, "期限は当日。", related="本文にない。")
        question = self.editorial("contradiction", a, "どちらの期限が正しいですか？", related=b, mode="question")
        self.assertEqual((question["line"], question["related_line"]), (3, 5))
        prev = self.original.read_bytes()
        self.decision(question)
        self.assertEqual(self.original.read_bytes(), prev)
        self.decision(question, "undo")
        fact = self.editorial("fact", a, "期限は当日。", sources=self.evidence)
        self.current.write_text("出典が改訂された。")
        with self.assertRaisesRegex(ValueError, "変わりました"):
            self.decision(fact)
        self.assertEqual(self.original.read_bytes(), prev)
        correction = self.editorial("contradiction", a, "確認は当日。", related=b, sources=self.evidence)
        peer_edit = self.editorial("structure", b, "当日のうちに点検する。")
        self.decision(peer_edit)
        with self.assertRaisesRegex(ValueError, "照合した一節"):
            self.decision(correction)

    def test_document_diagrams_added_improved_and_restored(self):
        old = "\x60\x60\x60mermaid\nflowchart LR\n A[受付] --> B[公開]\n\x60\x60\x60"
        new = old.replace(" --> B", " --> C[確認] --> B")
        quote = "順に進みます。"
        self.original.write_text(quote)
        for invalid in ("図の追加を提案する。", new.replace("flowchart", "%%{init: {}}%%\nflowchart"),
                        new.replace("\n A", '\n click A "https://example.invalid"\n A')):
            with self.subTest(invalid=invalid), self.assertRaisesRegex(ValueError, "Mermaid"):
                self.editorial("diagram", quote, invalid)
        add = self.editorial("diagram", quote, quote + "\n\n" + old)
        self.decision(add)
        change = self.editorial("diagram", old, new)
        self.decision(change)
        self.assertIn("C[確認]", self.original.read_text())
        self.decision(change, "undo")
        self.decision(add, "undo")
        self.assertEqual(self.original.read_text(), quote)

    def test_pdf_office_editorial_memo_identifies_location_and_preserves_bytes(self):
        path = self.write("docs/引継ぎ.pdf", "%PDF")
        kwargs = dict(path=path, mode="memo")
        with self.assertRaisesRegex(ValueError, "ページ"):
            self.editorial("structure", "参照先は別紙。", "冒頭に参照先を書く。", **kwargs)
        row = self.editorial("structure", "参照先は別紙。", "冒頭に参照先を書く。", location="3ページ・対象", **kwargs)
        self.decision(row)
        self.assertEqual(path.read_bytes(), b"%PDF")
        with self.assertRaisesRegex(ValueError, "Markdown"):
            self.editorial("structure", "参照先は別紙。", "本文", path=path, mode="edit", location="p.3")

    def test_editorial_recovers_interruption_alongside_an_applied_sibling(self):
        self.original.write_text("甲の箇所。乙の箇所。丙の箇所。")
        a = self.editorial("structure", "甲の箇所。", "始まり。")
        b = self.editorial("contradiction", "乙の箇所。", "丙の箇所。", related="丙の箇所。")
        self.decision(a)
        save = self.service._save
        def interrupt(row, status):
            if status == "applied":
                raise OSError("simulated power loss")
            save(row, status)
        with patch.object(self.service, "_save", side_effect=interrupt), self.assertRaises(OSError):
            self.decision(b)
        with self.assertRaisesRegex(ValueError, "処理途中"):
            self.decision(a, "undo")
        self.decision(b)
        self.decision(a, "undo")
        self.decision(b, "undo")
        self.assertEqual(self.original.read_text(), "甲の箇所。乙の箇所。丙の箇所。")

    def test_question_can_be_recorded_after_an_unrelated_edit_on_the_same_document(self):
        prev = "手順です。\n担当は甲。\n担当は乙。"
        self.original.write_text(prev)
        question = self.editorial("contradiction", "担当は甲。", "担当を確認する。", related="担当は乙。", mode="question")
        edit = self.editorial("structure", "手順です。", "担当者が決まったら、次の手順に進んでください。")
        self.decision(edit)
        updated = self.original.read_bytes()
        self.decision(question)
        self.assertEqual(self.original.read_bytes(), updated)
        self.decision(edit, "undo")
        self.decision(question, "undo")
        self.assertEqual(self.original.read_text(), prev)

    def test_layout_moves_only_approved_code_or_configuration_and_preserves_executable_mode(self):
        one = self.write("scripts/publish.sh", "#!/bin/sh\nprintf 'done\\n'\n")
        one.chmod(0o751)
        two = self.write("colour.toml", "colour = 'green'\n")
        picked = self.service.select_layout(self.key, ["scripts/publish.sh", "colour.toml"])["selection"]
        a = self.relocate(one, "tools/publish.sh", picked)
        b = self.relocate(two, "src/colour.toml", picked)
        self.assertEqual(a["impacts"], [])
        self.assertEqual(b["impacts"], [])
        self.decision(a)
        self.assertEqual((self.root / a["to"]).stat().st_mode & 0o777, 0o751)
        self.assertTrue(two.exists())
        self.assertFalse((self.root / b["to"]).exists())
        self.decision(b)
        self.assertFalse(two.exists())
        self.decision(b, "undo")
        self.assertEqual(digest(two), b["revision"])
        self.decision(a, "undo")
        self.assertEqual(digest(one), a["revision"])

    def test_layout_displays_readme_ci_and_module_references_then_rechecks_apply_and_undo(self):
        code = self.write("scripts/palette.py", "COLOUR = 'green'\n")
        doc = self.write("README.md", "# Run\n[色](scripts/palette.py)\n")
        ci = self.write(".github/workflows/build.yml", "steps:\n  - run: python scripts/palette.py\n")
        caller = self.write("build.py", "from scripts import palette\n")
        row = self.relocate(code, "tools/palette.py")
        self.assertEqual({(i["path"], i["line"]) for i in row["impacts"]},
                         {("README.md", 2), (".github/workflows/build.yml", 2), ("build.py", 1)})
        with self.assertRaisesRegex(ValueError, "影響"):
            self.decision(row)
        self.assertTrue(code.exists())
        doc.write_text("[色](tools/palette.py)")
        ci.write_text("steps:\n  - run: python tools/palette.py\n")
        caller.write_text("from tools import palette\n")
        self.assertEqual(self.service.layout_impacts(self.key, row["id"]), [])
        self.decision(row)
        with self.assertRaisesRegex(ValueError, "影響"):
            self.decision(row, "undo")
        doc.unlink()
        ci.unlink()
        caller.unlink()
        self.decision(row, "undo")
        self.assertTrue(code.exists())

    def test_layout_detects_js_relative_imports_outgoing_dependencies_and_late_references(self):
        lib = self.write("old/colours.ts", "export const colour = 'green';")
        consumer = self.write("old/page.ts", "import { colour } from './colours';")
        row = self.relocate(lib, "src/colours.ts")
        self.assertIn("old/page.ts", [i["path"] for i in row["impacts"]])
        self.write("old/entry.ts", "import { colour } from './colours.js';")
        self.assertIn("old/entry.ts", [i["path"] for i in self.service.layout_impacts(self.key, row["id"])])
        other = self.relocate(consumer, "src/page.ts")
        self.assertIn("このファイルからの相対参照", [i["reason"] for i in other["impacts"]])
        config = self.write("charts.yaml", "colour: green")
        plan = self.relocate(config, "src/charts.yaml")
        self.assertEqual(plan["impacts"], [])
        self.write("package.json", '{"scripts":{"task":"render --config charts.yaml"}}')
        with self.assertRaisesRegex(ValueError, "package.json"):
            self.decision(plan)
        (self.root / "package.json").write_text('{"scripts":{"task":"render --config src/charts.yaml"}}')
        self.assertEqual(self.service.layout_impacts(self.key, plan["id"]), [])
        self.decision(plan)

    def test_layout_checks_implicit_module_and_recovers_interrupted_move(self):
        code = self.write("infra/outputs.tf", 'output "name" { value = "demo" }\n')
        sibling = self.write("infra/main.tf", 'locals { label = "demo" }\n')
        row = self.relocate(code, "src/infra/outputs.tf")
        self.assertIn("infra/main.tf", [i["path"] for i in row["impacts"]])
        with self.assertRaisesRegex(ValueError, "同じフォルダ"):
            self.decision(row)
        sibling.unlink()
        self.assertEqual(self.service.layout_impacts(self.key, row["id"]), [])
        real_unlink = Path.unlink
        def interrupted(path, *args, **kwargs):
            if path == code:
                raise OSError("移動元を外す直前に中断")
            return real_unlink(path, *args, **kwargs)
        with patch.object(Path, "unlink", interrupted), self.assertRaises(OSError):
            self.decision(row)
        self.assertTrue(code.samefile(self.root / row["to"]))
        self.decision(row)
        self.assertFalse(code.exists())
        self.decision(row, "undo")
        self.assertEqual(digest(code), row["revision"])

    def test_layout_changed_protection_and_destination_collision_are_checked_after_selection(self):
        source = self.write("tables.toml", 'format = "csv"')
        row = self.relocate(source, "tools/tables.toml")
        updated = Organizer(self.ws, [{"path": str(self.root), "allow": ["tools"]}], set())
        with self.assertRaises(ValueError):
            updated.decide(self.key, row["id"], "apply", True, review_token(row))
        dest = self.write(row["to"], 'format = "json"')
        with self.assertRaisesRegex(ValueError, "同名"):
            self.decision(row)
        self.assertEqual(dest.read_text(), 'format = "json"')
        dest.unlink()
        index = self.ws / "data/projects/demo.yaml"
        index.parent.mkdir()
        index.write_text("links:\n  - url: " + source.as_uri() + "\n")
        self.assertIn("workspace/data/projects/demo.yaml", [i["path"] for i in self.service.layout_impacts(self.key, row["id"])])
        self.write("Makefile", "run:\n\ttool --config tables.toml\n")
        protected = Organizer(self.ws, [{"path": str(self.root), "allow": ["Makefile"]}], set())
        self.assertIn("Makefile", [i["path"] for i in protected.layout_impacts(self.key, row["id"])])
        self.assertEqual(digest(source), row["revision"])

    def test_scan_reasons_dates_and_bounds(self):
        old = (date.today() - timedelta(days=100)).isoformat()
        self.write("docs/overview.md", f"# 資料の題\n> 最終更新: {old}\n")
        self.write("docs/最新版.md", "# 申請\n> 状態: 要確認\n")
        self.write("docs/new.md", "# 現行\n")
        self.write("見積.pdf", "fixture")
        self.write("README.md", "# 上部の入口\n")
        self.write("docs/published/final.md", "公開中")
        self.write("shared/copy.md", "参照のみ")
        for name in ("fixed", "vendor-files", ".private", "tools", "archive", "data"):
            self.write(f"{name}/copy.md", "対象外")
        self.write("非公開.private.md", "対象外")
        (self.root / "入口.md").symlink_to(self.original)
        results = self.service.board(self.key)
        files = {i["path"]: i for i in results["items"]}
        self.assertEqual(set(files), {"受入手順.md", "見積.pdf", "docs/overview.md", "docs/最新版.md"})
        self.assertEqual(files["docs/overview.md"]["flags"], ["age"])
        self.assertEqual(files["docs/overview.md"]["date_from"], "document")
        self.assertEqual(files["docs/overview.md"]["title"], "資料の題")
        self.assertEqual(set(files["docs/最新版.md"]["flags"]), {"name", "marked"})
        self.assertEqual(results["total"], 5)
        self.assertFalse(self.service.records.exists(), "棚卸だけで保存データを作らない")
        self.assertNotIn("docs/overview.md", [x["path"] for x in self.service.board(self.key, 180)["items"]])

    def test_workspace_docs_and_nested_registrations(self):
        folder = self.service.folder("workspace")
        dest = folder.root / "報告.md"
        dest.write_text("資料", encoding="utf-8")
        row = self.service.propose("workspace", {"path": "報告.md", "revision": digest(dest), "kind": "move",
                                                "to": "運用/報告.md", "reason": "運用に分類"})
        self.service.decide("workspace", row["id"], "apply", True, review_token(row))
        self.assertEqual((folder.root / "運用/報告.md").read_text(), "資料")
        inner = self.write("docs/published/offline/書類.md", "固定先").parent
        service = Organizer(self.ws, self.config + [{"path": str(inner)}], set())
        self.assertNotIn(str(inner), [f["path"] for f in service.folders()])

    def test_rejects_protected_paths_and_changed_registration(self):
        outside = self.base / "other"
        outside.mkdir()
        (self.root / "alias").symlink_to(outside, target_is_directory=True)
        folder = self.service.folder(self.key)
        for name in ["../other/a.md", str(self.original), ".config/a.md", "alias/a.md", "fixed/memo.md",
                     "shared/base.md", "docs/published/old.md", "docs/secret.private.md", "docs/tmp.py",
                     "docs/README.md", "archive/.hidden/x.md", "docs/../資料.md", "tools/new.md"]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                folder.resolve(name, destination=True)
        r = self.draft()
        (self.root / "docs").symlink_to(outside, target_is_directory=True)
        with self.assertRaises(ValueError):
            self.decision(r)
        self.assertFalse(list(outside.iterdir()))
        changed = Organizer(self.ws, [{"path": str(self.root), "role": "資料"}], set())
        with self.assertRaises(ValueError):
            changed.decide(self.key, r["id"], "apply", True, review_token(r))
        self.assertTrue(self.original.is_file())

    def test_approval_is_required_and_retries_do_not_repeat_move(self):
        row = self.draft()
        self.assertEqual(row["id"], self.draft()["id"])
        dest = self.root / row["to"]
        with self.assertRaises(ValueError):
            self.decision(row, confirmed=False)
        self.assertTrue(self.original.exists())
        self.assertFalse(dest.exists())
        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(list(pool.map(lambda _: self.decision(row)["status"], range(2))), ["applied"] * 2)
        self.assertFalse(self.original.exists())
        self.assertEqual(digest(dest), row["revision"])
        self.assertEqual(self.service.rows(self.key)[0]["status"], "applied")
        self.decision(row, "undo")
        self.decision(row, "undo")
        self.assertEqual(digest(self.original), row["revision"])
        self.assertFalse(dest.exists())
        with self.assertRaises(ValueError):
            self.decision(row)

    def test_move_preserves_collision_and_rejects_changed_original(self):
        row = self.draft()
        dest = self.write(row["to"], "同名の別資料")
        with self.assertRaisesRegex(ValueError, "同名"):
            self.decision(row)
        self.assertEqual(dest.read_text(), "同名の別資料")
        dest.unlink()
        self.original.write_text("別の編集", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "変わりました"):
            self.decision(row)
        self.assertTrue(self.original.is_file())
        self.assertFalse(dest.exists())
        self.decision(row, "dismiss")
        self.assertEqual(self.service.rows(self.key)[0]["status"], "dismissed")

    def test_links_checked_again_when_applying_and_undoing(self):
        from urllib.parse import quote
        row = self.draft()
        index = self.write("README.md", f"[受入](<{quote(self.original.name)}#準備>)\n")
        with self.assertRaisesRegex(ValueError, "README.md"):
            self.decision(row)
        index.unlink()
        self.decision(row)
        self.write("docs/index.md", "[現行](ops/01_procedure_accept.md)")
        with self.assertRaisesRegex(ValueError, "docs/index.md"):
            self.decision(row, "undo")
        self.assertFalse(self.original.exists())

    def test_outgoing_links_and_recorded_task_references(self):
        self.original.write_text("![図](media/image.png)", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "相対リンク"):
            self.draft()
        self.original.write_text("[出典](https://example.test/spec)", encoding="utf-8")
        index = self.ws / "data/projects/demo.yaml"
        index.parent.mkdir()
        index.write_text("links:\n  - url: " + self.original.as_uri() + "\n", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "demo.yaml"):
            self.draft()

    def test_encoded_spaces_parentheses_and_self_links_survive_rename_checks(self):
        from urllib.parse import quote
        source = self.write("docs/old guide(1).md", "# 案内\n")
        index = self.write("README.md", f"[案内](docs/{quote(source.name)})")
        for target in [f"docs/{quote(source.name)}", "<docs/old guide(1).md>"]:
            index.write_text(f"[案内]({target})")
            with self.assertRaisesRegex(ValueError, "README.md"):
                self.draft(path=source)
        index.unlink()
        source.write_text("[この版](old%20guide(1).md)")
        with self.assertRaisesRegex(ValueError, "リンク"):
            self.draft(path=source, to="docs/guide.md")

    def test_decision_uses_the_version_of_the_proposal_that_was_shown(self):
        row = self.draft()
        file = self.service.records / (row["id"] + ".json")
        changed = json.loads(file.read_text())
        changed["to"] = "archive/elsewhere.md"
        file.write_text(json.dumps(changed))
        with self.assertRaisesRegex(ValueError, "表示後"):
            self.decision(row)
        self.assertTrue(self.original.is_file())
        self.assertFalse((self.root / changed["to"]).exists())

    def test_failed_initial_write_can_be_dismissed_and_later_edits_are_preserved(self):
        row = self.draft()
        with patch("os.link", side_effect=PermissionError("書き込み不可")), self.assertRaises(PermissionError):
            self.decision(row)
        self.assertEqual(self.service.rows(self.key)[0]["status"], "pending")
        self.assertEqual(self.decision(row, "dismiss")["status"], "dismissed")

    def test_office_excerpt_and_revision_note(self):
        src = self.root / "docs/配布手順.docx"
        src.parent.mkdir(exist_ok=True)
        with zipfile.ZipFile(src, "w") as z:
            z.writestr("word/document.xml", "<document><p><t>配布は翌日</t></p></document>")
        os.utime(src, (1_500_000_000, 1_500_000_000))
        scan = self.service.board(self.key)
        self.assertIn("docs/配布手順.docx", [i["path"] for i in scan["items"]])
        self.assertIn("配布は翌日", inspect(self.service.folder(self.key), "docs/配布手順.docx")["excerpt"])
        row = self.draft("note", src, before="配布は翌日", after="配布は当日")
        self.decision(row)
        self.assertEqual(digest(src), row["revision"])
        self.assertNotIn("docs/配布手順.docx", [i["path"] for i in self.service.board(self.key)["items"]])
        self.decision(row, "undo")
        self.assertEqual(digest(src), row["revision"])

    def test_patch_preserves_unaffected_bytes_and_undo_checks_revision(self):
        body = b"\xef\xbb\xbf# Title\r\n\r\nold\r\nline\r\nnext without newline"
        self.original.write_bytes(body)
        self.original.chmod(0o640)
        row = self.draft("update", before="old\nline", after="new\nline")
        self.assertEqual(self.original.read_bytes(), body)
        self.decision(row)
        self.assertEqual(self.original.read_bytes(), body.replace(b"old", b"new"))
        self.assertEqual(self.original.stat().st_mode & 0o777, 0o640)
        self.decision(row, "undo")
        self.assertEqual(self.original.read_bytes(), body)
        second = self.draft("update", before="old\nline", after="new\nline")
        self.decision(second)
        self.original.write_text("その後の変更")
        with self.assertRaisesRegex(ValueError, "変わりました"):
            self.decision(second, "undo")
        self.assertEqual(self.original.read_text(), "その後の変更")

    def test_update_needs_evidence_and_unambiguous_patch(self):
        for sources in ([], [{"url": "file:///tmp/test", "title": "出典", "checked": date.today().isoformat()}],
                        [{**self.evidence[0], "checked": "2999-01-01"}]):
            with self.subTest(sources=sources), self.assertRaises(ValueError):
                self.draft("update", sources=sources)
        self.original.write_text("あああ", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "一か所"):
            self.draft("update", before="ああ")
        self.original.write_text("同じ一節\n同じ一節", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "一か所"):
            self.draft("update", before="同じ一節")
        row = self.draft("update", before="同じ一節\n同じ一節")
        self.current.write_text("仕様が変わった", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "変わりました"):
            self.decision(row)

    def test_unchanged_review_uses_original_revision_and_inspection_date(self):
        src = self.write("docs/guide.md", "# 設定\n> 最終更新: 2020-01-02\n現行手順")
        row = self.draft("keep", src)
        self.decision(row)
        self.assertEqual(digest(src), row["revision"])
        candidates = lambda: [i["path"] for i in self.service.board(self.key)["items"]]
        self.assertNotIn("docs/guide.md", candidates())
        self.decision(row, "undo")
        self.assertIn("docs/guide.md", candidates())
        self.decision(self.draft("keep", src))
        src.write_text("# 別の設定\n> 最終更新: 2020-01-02\n")
        self.assertIn("docs/guide.md", candidates())

    def test_interrupted_move_and_update_can_resume(self):
        for kind in ["move", "update"]:
            with self.subTest(kind=kind):
                row = self.draft(kind)
                save = self.service._save

                def interrupt(r, status):
                    if status == "applied":
                        raise OSError("履歴保存前の中断")
                    save(r, status)

                with patch.object(self.service, "_save", interrupt), self.assertRaises(OSError):
                    self.decision(row)
                self.assertEqual(self.service.rows(self.key)[0]["status"], "applying")
                self.assertEqual(self.decision(row)["status"], "applied")
                self.decision(row, "undo")
                self.assertEqual(digest(self.original), row["revision"])

    def test_partial_link_creation_and_external_same_content_are_distinct(self):
        row = self.draft()
        dest = self.root / row["to"]
        dest.parent.mkdir(parents=True)
        dest.write_bytes(self.original.read_bytes())
        with self.assertRaisesRegex(ValueError, "同名"):
            self.decision(row)
        dest.unlink()
        real_unlink = Path.unlink

        def fail_unlink(path, *args, **kwargs):
            if path == self.original:
                raise OSError("リンク作成直後の中断")
            real_unlink(path, *args, **kwargs)

        with patch.object(Path, "unlink", fail_unlink), self.assertRaises(OSError):
            self.decision(row)
        self.assertTrue(dest.samefile(self.original))
        self.decision(row)
        self.assertFalse(self.original.exists())
        self.assertEqual(digest(dest), row["revision"])
