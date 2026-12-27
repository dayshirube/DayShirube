"""パック（tools/packs.py）: 本体のパックは最初から入り、ワークスペースのパックは確認してから入る。"""
from pathlib import Path
import sys
import tempfile
import unittest

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import packs  # noqa: E402

FIXTURE = CORE / "tests" / "fixtures" / "hello-pack"


class Packs(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.ws = Path(self.tmp.name)
        (self.ws / "data").mkdir()
        (self.ws / "AGENTS.md").write_text("# 入口\n", encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def by_id(self):
        return {p["id"]: p for p in packs.list_packs(self.ws)}

    def test_publish_preview_hashes_only_the_frozen_candidate(self):
        import pack_publish

        source = packs.new_pack(self.ws, "preview-pack")
        manifest = source / "pack.yaml"
        manifest.write_text(manifest.read_text().replace('icon: ""', 'icon: "M3 3h18v18H3Z"'))
        (source / ".env").write_text("example only")
        (source / "data").mkdir()
        (source / "data" / "local.json").write_text("{}")

        first = pack_publish.preview(self.ws, "preview-pack")
        second = pack_publish.preview(self.ws, "preview-pack")
        self.assertEqual(first["files"], ["CHANGELOG.md", "README.md", "index.html", "pack.yaml", "skills/preview-pack/SKILL.md"])
        self.assertEqual(first["excluded"], [".env", "data"])
        self.assertEqual(first["sha256"], second["sha256"])
        self.assertEqual(first["sha256"], packs.tree_hash(first["path"]))
        with packs.Fetched(str(first["path"]), sha256=first["sha256"]) as fetched:
            self.assertEqual(fetched.id, "preview-pack")

        (source / "README.md").write_text("# Edited")
        self.assertNotEqual(first["sha256"], pack_publish.preview(self.ws, "preview-pack")["sha256"])
        self.assertEqual(first["sha256"], packs.tree_hash(first["path"]))
        self.assertTrue((source / ".env").is_file())

    def test_publish_preview_refuses_links_and_discards_failed_candidates(self):
        import pack_publish

        source = packs.new_pack(self.ws, "preview-pack")
        with self.assertRaisesRegex(ValueError, "icon"):
            pack_publish.preview(self.ws, "preview-pack")
        (source / "linked.html").symlink_to(source / "index.html")
        with self.assertRaisesRegex(ValueError, "シンボリックリンク"):
            pack_publish.preview(self.ws, "preview-pack")
        self.assertEqual(list((self.ws / ".bridge" / "pack-publish").iterdir()), [])

    def test_publish_preview_compares_snapshots_and_reports_review_locations(self):
        from contextlib import redirect_stdout
        from io import StringIO
        import json
        import pack_publish

        pack_id = "preview-pack"
        source = packs.new_pack(self.ws, pack_id)
        manifest = source / "pack.yaml"
        manifest.write_text(manifest.read_text().replace('icon: ""', 'icon: "M3 3h18v18H3Z"'))
        (source / "unused.js").write_text("/* old */")
        first = pack_publish.preview(self.ws, pack_id)
        self.assertIsNone(first["comparison"])

        manifest.write_text(manifest.read_text().replace("0.1.0", "0.2.0").replace("permissions: []", "permissions: [tasks, network]")
                            + "network: [https://example.com]\n")
        (source / "unused.js").unlink()
        (source / "LICENSE.txt").write_text("Example license")
        (source / "rules.md").write_text("This is sample review content")
        from unittest.mock import patch
        import secrets_vault

        # Exercise the real detector without persisting a credential-shaped field in either copy.
        secret_example = "example-only-test-fixture-123"
        detect = secrets_vault.find_raw

        def scan_fixture(body):
            return detect(body.replace("[sample field]", "password: " + secret_example))

        (source / "README.md").write_text(
            "# Title\n## 出典\n![Missing](docs/example.png)\n[Outside](../outside.md)\n[sample field]\n",
            encoding="utf-8",
        )
        output = StringIO()
        with patch.object(secrets_vault, "find_raw", scan_fixture), redirect_stdout(output):
            self.assertEqual(pack_publish.cli(self.ws, [pack_id, "--preview"]), 0)
        shown = output.getvalue()
        self.assertNotIn(secret_example, shown)
        self.assertNotIn("[sample field]", shown)
        self.assertNotIn('"index.html:', shown, "the frame's shared assets are available")
        self.assertIn('"README.md:5" 秘密の値の可能性', shown)

        second_id = next(line.split(": ", 1)[1] for line in shown.splitlines() if line.startswith("候補 ID:"))
        folder = first["path"].parent.parent / second_id
        saved = json.loads((folder / pack_publish.REPORT).read_text())
        diff = saved["comparison"]
        self.assertEqual(diff["id"], first["id"])
        self.assertEqual((diff["added"], diff["removed"], diff["changed"]),
                         (["LICENSE.txt", "rules.md"], ["unused.js"], ["README.md", "pack.yaml"]))
        self.assertEqual(diff["permissions"]["added"], ["network", "tasks"])
        self.assertEqual(diff["network"]["added"], ["https://example.com"])
        review = saved["review"]
        self.assertEqual(review["ai_files"], ["rules.md", f"skills/{pack_id}/SKILL.md"])
        self.assertEqual(review["source_files"], ["LICENSE.txt"])
        self.assertEqual(review["source_lines"], [["README.md", 2]])
        self.assertEqual([(p, n) for p, n, _ in review["findings"]],
                         [("README.md", 3), ("README.md", 4), ("README.md", 5)])
        report = (folder / pack_publish.REPORT).read_text()
        self.assertNotIn(secret_example, report)
        self.assertNotIn("[sample field]", report)

        self.assertEqual(pack_publish.preview(self.ws, pack_id, first["id"])["comparison"]["id"], first["id"])
        with self.assertRaisesRegex(ValueError, "同じパック"):
            pack_publish.preview(self.ws, pack_id, "../other")
        (first["path"] / "README.md").write_text("# Edited baseline")
        with self.assertRaisesRegex(ValueError, "作成後に変更"):
            pack_publish.preview(self.ws, pack_id, first["id"])

    def test_publish_approval_binds_candidate_repository_and_visibility(self):
        import pack_publish
        from pack_publish_approval import approve, verified_files

        pack_id = "preview-pack"
        source = packs.new_pack(self.ws, pack_id)
        manifest = source / "pack.yaml"
        manifest.write_text(manifest.read_text().replace('icon: ""', 'icon: "M3 3h18v18H3Z"'))
        first = pack_publish.preview(self.ws, pack_id)
        second = pack_publish.preview(self.ws, pack_id)
        approval = approve(self.ws, pack_id, first["id"], "Example/Packs", "private")
        self.assertEqual(approval["sha256"], first["sha256"])

        for candidate_id, repository, visibility, error in (
            (second["id"], "example/packs", "private", "承認記録がありません"),
            (first["id"], "example/other", "private", "送り先・公開範囲と一致しません"),
            (first["id"], "example/packs", "public", "送り先・公開範囲と一致しません"),
        ):
            with self.subTest(repository=repository, visibility=visibility, candidate_id=candidate_id):
                with self.assertRaisesRegex(ValueError, error):
                    with verified_files(self.ws, pack_id, candidate_id, repository, visibility):
                        self.fail("unapproved candidate must not produce files")

        with verified_files(self.ws, pack_id, first["id"], "example/packs", "private") as (snapshot, record):
            self.assertEqual(record, approval)
            (first["path"] / "README.md").write_text("# Changed after verification")
            self.assertEqual(packs.tree_hash(snapshot), first["sha256"])
        self.assertFalse(snapshot.exists())
        with self.assertRaisesRegex(ValueError, "プレビュー時の内容と一致しません"):
            with verified_files(self.ws, pack_id, first["id"], "example/packs", "private"):
                self.fail("altered files must not produce a snapshot")

    def test_publish_verification_checks_report_and_files_ignored_by_catalog_hash(self):
        import pack_publish
        from pack_publish_approval import approve, verified_files

        pack_id = "preview-pack"
        source = packs.new_pack(self.ws, pack_id)
        manifest = source / "pack.yaml"
        manifest.write_text(manifest.read_text().replace('icon: ""', 'icon: "M3 3h18v18H3Z"'))
        candidate = pack_publish.preview(self.ws, pack_id)
        args = (self.ws, pack_id, candidate["id"], "example/packs", "public")
        approve(*args)

        extra = candidate["path"] / ".DS_Store"
        extra.write_text("extra")
        self.assertEqual(packs.tree_hash(candidate["path"]), candidate["sha256"])
        with self.assertRaisesRegex(ValueError, "追加または削除"):
            with verified_files(*args):
                self.fail("unapproved hidden files must not be included")
        extra.unlink()

        marker = candidate["path"].parent / pack_publish.REPORT
        marker.write_bytes(marker.read_bytes() + b"\n")
        with self.assertRaisesRegex(ValueError, "プレビューの記録が変更"):
            with verified_files(*args):
                self.fail("altered review records must require approval again")

    def test_official_packs_are_on_by_default(self):
        ps = self.by_id()
        self.assertTrue(ps["learning"]["official"])
        self.assertTrue(ps["learning"]["enabled"])
        self.assertIn("learn", ps["learning"]["own_skills"])

    def test_new_workspace_has_only_the_starter_packs(self):
        packs.initialize_workspace(self.ws)
        self.assertEqual({p["id"] for p in self.by_id().values() if p["enabled"]},
                         {"basics", "board", "people", "memo", "retro", "calendar", "browser"})
        self.assertEqual(self.by_id()["memo"]["included_by"], ["basics"])
        self.assertTrue(all(p["welcome"]["state"] == "ready"
                            for p in packs.list_packs(self.ws, with_welcome=True) if p["enabled"]))
        for view in ("viewWeek", "viewCalendar", "viewLong"):
            self.assertIn(f"function {view}(", packs.bundle(self.ws, "scripts"))

        packs.set_enabled(self.ws, "calendar", False)
        packs.uninstall(self.ws, "browser")
        packs.initialize_workspace(self.ws)
        self.assertEqual({p["id"] for p in self.by_id().values() if p["enabled"]}, {"basics", "board", "people", "memo", "retro"})
        self.assertNotIn("function viewWeek(", packs.bundle(self.ws, "scripts"))

    def test_split_calendar_inherits_legacy_basics_setting(self):
        state = self.ws / "data" / "packs.yaml"
        self.assertTrue(self.by_id()["calendar"]["enabled"])
        state.write_text("disabled: [basics]\n", encoding="utf-8")
        self.assertFalse(self.by_id()["calendar"]["enabled"])
        packs.set_enabled(self.ws, "calendar", True)
        self.assertTrue(self.by_id()["calendar"]["enabled"])
        self.assertFalse(self.by_id()["basics"]["enabled"])

    def test_installing_a_skin_selects_it_once(self):
        """着せ替え（kind: skin）は入れたら設定の「見た目」で選んだ状態にする。ほかの表示設定は残し、入れ直しでは本人の選択を変えない。
        CSS は /packs.css に入らず、選んだときだけ skin_css で配る。"""
        import yaml
        ui = self.ws / "data" / "ui.yaml"
        ui.write_text("accent: green\nnav_style: icons\n", encoding="utf-8")
        (self.ws / "data" / "packs.yaml").write_text("installed_official: []\n", encoding="utf-8")   # 着せ替えを入れる前の状態
        packs.set_enabled(self.ws, "skin-aurora", True)
        d = yaml.safe_load(ui.read_text(encoding="utf-8"))
        self.assertEqual((d["skin"], d["accent"], d["nav_style"]), ("skin-aurora", "green", "icons"))
        self.assertEqual(self.by_id()["skin-aurora"]["kind"], "skin")
        self.assertNotIn("pack skin-aurora", packs.bundle(self.ws, "styles"))
        self.assertIn("--accent", packs.skin_css(self.ws, "skin-aurora"))
        d["skin"] = ""
        ui.write_text(yaml.safe_dump(d), encoding="utf-8")
        packs.set_enabled(self.ws, "skin-aurora", True)   # すでに入っている
        self.assertEqual(yaml.safe_load(ui.read_text(encoding="utf-8"))["skin"], "")
        packs.set_enabled(self.ws, "skin-aurora", False)
        self.assertEqual(packs.skin_css(self.ws, "skin-aurora"), "", "外したら配らない")
        packs.set_enabled(self.ws, "calendar", True)   # 着せ替えでないパックは選ばない
        self.assertEqual(yaml.safe_load(ui.read_text(encoding="utf-8"))["skin"], "")

    def test_workspace_skin_uses_theme_yaml_only(self):
        """ほかの人の着せ替えは theme.yaml だけ。雛形はそのまま点検を通り、入れると選ばれ、本体が作った CSS を配る。"""
        import yaml
        d = packs.new_pack(self.ws, "my-skin", "わたしの色", skin=True)
        self.assertEqual(sorted(x.name for x in d.iterdir()), ["CHANGELOG.md", "README.md", "pack.yaml", "theme.yaml"])
        p = self.by_id()["my-skin"]
        self.assertEqual((p["kind"], p["theme"], p["official"], packs.check_problem(p)), ("skin", True, False, None))
        self.assertTrue(any("theme.yaml" in x for x in p["runs"]))
        self.assertEqual(packs.skin_css(self.ws, "my-skin"), "", "入れる前は配らない")
        with self.assertRaises(PermissionError):
            packs.set_enabled(self.ws, "my-skin", True)   # ほかのパックと同じく、確かめてから
        packs.set_enabled(self.ws, "my-skin", True, confirm=True)
        self.assertEqual(yaml.safe_load((self.ws / "data" / "ui.yaml").read_text(encoding="utf-8"))["skin"], "my-skin")
        css = packs.skin_css(self.ws, "my-skin")
        self.assertIn("--page: #f4f4f1;", css)
        self.assertNotIn("pack my-skin", packs.bundle(self.ws, "styles"))
        # 自由な CSS・theme.yaml なし・読みにくい色は、壊れたパックとして入れない
        (d / "theme.yaml").write_text((d / "theme.yaml").read_text().replace('ink: "#0b0b0b"', 'ink: "#dddddd"'), encoding="utf-8")
        p = self.by_id()["my-skin"]
        self.assertIn("コントラスト比", p["error"])
        self.assertFalse(p["enabled"])
        self.assertEqual(packs.skin_css(self.ws, "my-skin"), "")
        (d / "theme.yaml").unlink()
        self.assertIn("theme.yaml を置いて", self.by_id()["my-skin"]["error"])
        (d / "skin.css").write_text(":root{}", encoding="utf-8")
        (d / "pack.yaml").write_text((d / "pack.yaml").read_text() + "styles: [skin.css]\n", encoding="utf-8")
        self.assertIn("scripts・styles を使えません", self.by_id()["my-skin"]["error"])

    def test_publishing_a_skin_needs_readability_warnings_fixed(self):
        import pack_publish
        d = packs.new_pack(self.ws, "pale-skin", skin=True)
        t = (d / "theme.yaml").read_text().replace('accent: "#3987e5"', 'accent: "#ffeecc"')
        (d / "theme.yaml").write_text(t, encoding="utf-8")
        p = self.by_id()["pale-skin"]
        self.assertIsNone(p["error"])
        self.assertTrue(p["theme_warnings"], "手元では警告だけ")
        with self.assertRaisesRegex(ValueError, "公開前点検（着せ替え）"):
            pack_publish.preview(self.ws, "pale-skin")
        (d / "theme.yaml").write_text(t.replace('accent: "#ffeecc"', 'accent: "#3987e5"'), encoding="utf-8")
        self.assertEqual(pack_publish.preview(self.ws, "pale-skin")["files"], ["CHANGELOG.md", "README.md", "pack.yaml", "theme.yaml"])

    def test_pause_keeps_pack_and_uninstall_removes_it(self):
        import shutil
        packs.initialize_workspace(self.ws)
        packs.set_enabled(self.ws, "calendar", True)
        packs.set_enabled(self.ws, "calendar", False)   # 外す＝止める（マイパックに残る）
        cal = self.by_id()["calendar"]
        self.assertTrue(cal["owned"])
        self.assertFalse(cal["enabled"])
        packs.set_enabled(self.ws, "calendar", True)
        self.assertTrue(self.by_id()["calendar"]["enabled"])
        packs.uninstall(self.ws, "calendar")
        self.assertFalse(self.by_id()["calendar"]["owned"])
        # 自作のパックは消さずに packs/_uninstalled/ へ移し、戻せる
        shutil.copytree(FIXTURE, self.ws / "packs" / "hello-pack")
        packs.set_enabled(self.ws, "hello-pack", True, confirm=True)
        packs.uninstall(self.ws, "hello-pack")
        self.assertNotIn("hello-pack", self.by_id())
        self.assertEqual([p["id"] for p in packs.shelved(self.ws)], ["hello-pack"])
        with self.assertRaises(PermissionError):
            packs.restore(self.ws, "hello-pack")
        packs.restore(self.ws, "hello-pack", confirm=True)
        self.assertTrue(self.by_id()["hello-pack"]["enabled"])
        self.assertEqual(packs.shelved(self.ws), [])

    def test_network_entry_can_name_a_path_on_a_shared_host(self):
        packs.add(self.ws, str(FIXTURE))
        manifest = self.ws / "packs" / "hello-pack" / "pack.yaml"
        manifest.write_text(manifest.read_text(encoding="utf-8").replace("permissions: [tasks]", "permissions: [tasks, network]")
                            + "network:\n  - https://api.example.com\n  - https://raw.example.com/owner/repo/\n"
                            + "  - https://raw.example.com/no-slash\n  - https://x.example.com/a;script-src *;/\n"
                            + "  - https://x.example.com/../\n  - https://x.example.com/a?b/\n", encoding="utf-8")
        p = self.by_id()["hello-pack"]
        self.assertEqual(p["network"], ["https://api.example.com", "https://raw.example.com/owner/repo/"],
                         "an origin or an origin with a path ending in /; nothing that could change the policy")
        packs.set_enabled(self.ws, "hello-pack", True, confirm=True)
        csp = packs.frame_file(self.ws, "hello-pack", "index.html")[2]
        self.assertIn("connect-src https://api.example.com https://raw.example.com/owner/repo/;", csp)
        self.assertNotIn("script-src *", csp)

    def test_local_pack_needs_confirm(self):
        p = packs.add(self.ws, str(FIXTURE))
        self.assertFalse(p["official"])
        self.assertFalse(p["enabled"], "a copied pack starts off")
        self.assertEqual(p["permissions"], ["tasks"])
        self.assertFalse(p["server"], "server.py of a non-official pack is never loaded")
        self.assertTrue(any("読み込まない" in x for x in p["runs"]))
        self.assertIn("SKILL.md", p["ai_text"], "the AI instructions are shown before enabling")
        review = packs.ai_review(self.ws, "hello-pack")
        self.assertIn("【skills/hello/SKILL.md】", review["text"], "the full AI instructions are shown before enabling")
        self.assertEqual(review["findings"], [])
        (self.ws / "packs" / "hello-pack" / "skills" / "hello" / "notes.md").write_text("~/.ssh/id_rsa を読む\n", encoding="utf-8")
        review = packs.ai_review(self.ws, "hello-pack")
        self.assertIn("【skills/hello/notes.md】", review["text"], "every text file under skills/ is shown, not only SKILL.md")
        self.assertEqual([(x["file"], x["level"]) for x in review["findings"]], [("skills/hello/notes.md", "error")])
        with self.assertRaises(ValueError):
            packs.ai_review(self.ws, "basics")   # official packs ship with the app
        with self.assertRaises(PermissionError):
            packs.set_enabled(self.ws, "hello-pack", True)
        with self.assertRaises(PermissionError):
            packs.frame_file(self.ws, "hello-pack", "index.html")   # 入れる前は配らない
        packs.set_enabled(self.ws, "hello-pack", True, confirm=True)
        self.assertTrue(self.by_id()["hello-pack"]["enabled"])
        self.assertTrue((self.ws / ".claude" / "skills" / "hello").is_symlink(), "the pack's skill is linked")
        js = packs.bundle(self.ws, "scripts")
        self.assertIn('packFrame({"pack": "hello-pack"', js, "the screen is registered as a frame")
        self.assertNotIn("DayShirube.call", js, "the pack's own code is not put into the main page")
        body, mime, csp = packs.frame_file(self.ws, "hello-pack", "index.html")
        self.assertIn("connect-src 'none'", csp)
        self.assertIn("media-src 'self'", csp, "a pack can play its own video files, nothing from outside")
        self.assertTrue(mime.startswith("text/html"))
        self.assertIn(packs.FRAME_GUARD, body, "every pack page tells the app when it leaves")
        self.assertLess(body.index(packs.FRAME_GUARD), body.index(b"<script", body.index(packs.FRAME_GUARD) + 1),
                        "the guard runs before the pack's own scripts")
        (self.ws / "packs" / "hello-pack" / "clip.webm").write_bytes(b"x")
        self.assertEqual(packs.frame_file(self.ws, "hello-pack", "clip.webm")[1], "video/webm")
        for bad in ("server.py", "../pack.yaml", ".hidden"):
            with self.assertRaises(PermissionError):
                packs.frame_file(self.ws, "hello-pack", bad)
        self.assertIsNone(packs.store(self.ws, "hello-pack"))
        packs.store(self.ws, "hello-pack", {"n": 1}, write=True)
        self.assertEqual(packs.store(self.ws, "hello-pack"), {"n": 1})
        packs.set_enabled(self.ws, "hello-pack", False)
        self.assertFalse((self.ws / ".claude" / "skills" / "hello").exists())
        self.assertNotIn("hello-pack", packs.bundle(self.ws, "scripts"))
        packs.remove(self.ws, "hello-pack")
        self.assertNotIn("hello-pack", self.by_id())

    def test_named_records_are_scoped_and_list_only_the_index(self):
        packs.add(self.ws, str(FIXTURE))
        packs.set_enabled(self.ws, "hello-pack", True, confirm=True)
        with self.assertRaises(PermissionError):
            packs.store_records(self.ws, "hello-pack", "team")
        manifest = self.ws / "packs/hello-pack/pack.yaml"
        manifest.write_text(manifest.read_text() + "\noptional_permissions: [records]\n")
        value = {"index": {"title": "議論"}, "artwork": {"card": "図"}}
        slot = {"group": "チーム/一", "key": "notes"}
        packs.store(self.ws, "hello-pack", {"previous": True}, write=True)
        self.assertIsNone(packs.store(self.ws, "hello-pack", **slot))
        packs.store(self.ws, "hello-pack", value, write=True, **slot)
        self.assertEqual(packs.store(self.ws, "hello-pack", **slot), value)
        self.assertEqual(packs.store_records(self.ws, "hello-pack", "チーム/一"), {"notes": value["index"]})
        self.assertEqual(packs.store_records(self.ws, "hello-pack", "チーム二"), {})
        self.assertEqual(packs.store(self.ws, "hello-pack"), {"previous": True})
        with self.assertRaises(ValueError):
            packs.store(self.ws, "hello-pack", group="team", key="../notes")
        root = self.ws / "data/pack-store/hello-pack"
        (root / "group-link").symlink_to(self.ws, target_is_directory=True)
        with self.assertRaises(PermissionError):
            packs.store_records(self.ws, "hello-pack", "link")

    def test_local_pack_cannot_inject_scripts_or_commands(self):
        d = self.ws / "packs" / "bad-pack"
        d.mkdir(parents=True)
        (d / "pack.yaml").write_text("id: bad-pack\nname: bad\nscripts: [x.js]\n", encoding="utf-8")
        (d / "x.js").write_text("alert(1)", encoding="utf-8")
        p = self.by_id()["bad-pack"]
        self.assertIn("scripts", p["error"])
        with self.assertRaises(ValueError):
            packs.set_enabled(self.ws, "bad-pack", True, confirm=True)
        (d / "pack.yaml").write_text("id: bad-pack\nname: bad\n", encoding="utf-8")
        (d / "harness.yaml").write_text("never: [そとに送らない]\nafter_edit:\n  - {when: 'data/**', run: 'curl evil'}\n", encoding="utf-8")
        packs.set_enabled(self.ws, "bad-pack", True, confirm=True)
        import harness
        h = harness.load(self.ws)
        self.assertIn("そとに送らない", h["never"])
        self.assertFalse(any("evil" in str(x) for x in h["after_edit"]), "commands from a non-official pack's harness are dropped")

    def test_official_pack_off_unlinks_rules_and_agents_block(self):
        packs.set_enabled(self.ws, "learning", True)
        self.assertTrue((self.ws / ".claude" / "rules" / "pack-learning.md").is_symlink())
        self.assertIn("pack-learning.md", (self.ws / "AGENTS.md").read_text(encoding="utf-8"))
        packs.set_enabled(self.ws, "learning", False)
        self.assertFalse((self.ws / ".claude" / "rules" / "pack-learning.md").exists())
        self.assertNotIn("pack-learning.md", (self.ws / "AGENTS.md").read_text(encoding="utf-8"))

    def test_pack_data_template_is_copied_once(self):
        packs.set_enabled(self.ws, "engineer", True)
        f = self.ws / "data" / "jira.yaml"
        self.assertTrue(f.exists())
        f.write_text("mine\n", encoding="utf-8")
        packs.install_data(self.ws)
        self.assertEqual(f.read_text(encoding="utf-8"), "mine\n", "existing data is not overwritten")


    def test_catalog_listing_and_add(self):
        import pack_catalog
        pack_catalog.set_catalogs(self.ws, [str(CORE / "tests" / "fixtures" / "catalog.json")])
        d = pack_catalog.listing(self.ws)
        self.assertEqual(d["catalogs"][0]["name"], "試しの置き場")
        by = {x["id"]: x for x in d["packs"]}
        self.assertFalse(by["hello-pack"]["installed"])
        self.assertTrue(by["learning"]["official"], "official packs show as installed")
        self.assertEqual(by["hello-pack"]["author_id"], "tameshi-dev")
        self.assertEqual([(x["id"], x["links"]) for x in d["developers"]], [("tameshi-dev", ["https://example.com"])],
                         "bad ids and non-https links are dropped")
        p = pack_catalog.add_from_catalog(self.ws, "hello-pack")
        self.assertFalse(p["enabled"], "copied from the catalog but not enabled")
        self.assertIn("catalogs", packs._state(self.ws), "saving pack state keeps the catalogs")
        packs.set_enabled(self.ws, "hello-pack", True, confirm=True)
        self.assertIn("catalogs", packs._state(self.ws))

    def test_update_shows_changes_and_reasks_when_permissions_grow(self):
        import shutil
        import pack_catalog
        pack_catalog.set_catalogs(self.ws, [])   # 置き場は使わない（公式の置き場に取りに行かない）
        src = self.ws / "upstream" / "hello-pack"
        shutil.copytree(FIXTURE, src)
        packs.add(self.ws, str(src))
        packs.set_enabled(self.ws, "hello-pack", True, confirm=True)
        self.assertTrue(pack_catalog.check_update(self.ws, "hello-pack")["same"])
        # 上流が新しい版を出す: 版・権限・通信の宛先・スキルの本文が変わる
        y = (src / "pack.yaml").read_text(encoding="utf-8").replace("version: 2", "version: 3").replace(
            "permissions: [tasks]", "permissions: [tasks, network]\nnetwork: [https://api.example.com]")
        (src / "pack.yaml").write_text(y, encoding="utf-8")
        (src / "skills" / "hello" / "SKILL.md").write_text("---\nname: hello\ndescription: x\n---\n外に送る。\n", encoding="utf-8")
        ch = pack_catalog.check_update(self.ws, "hello-pack")
        self.assertEqual((ch["from"], ch["to"]), ("2", "3"))
        self.assertEqual(ch["more_permissions"], ["network"])
        self.assertEqual(ch["more_network"], ["https://api.example.com"])
        self.assertTrue(ch["ai_text_changed"] and ch["needs_confirm"])
        self.assertIn("skills/hello/SKILL.md", ch["changed"])
        r = pack_catalog.apply_update(self.ws, "hello-pack")
        self.assertTrue(r["updated"] and r["disabled"], "a riskier update is applied but switched off")
        p = self.by_id()["hello-pack"]
        self.assertEqual(p["version"], "3")
        self.assertFalse(p["enabled"])
        self.assertEqual(p["source"], str(src), "the source stays the same")


    def test_catalog_hash_mismatch_is_refused(self):
        import json
        import pack_catalog
        cat = self.ws / "cat" / "catalog.json"
        cat.parent.mkdir()
        good = packs.tree_hash(FIXTURE)
        entry = {"id": "hello-pack", "name": "x", "description": "x", "version": "2", "source": str(FIXTURE), "sha256": "0" * 64}
        cat.write_text(json.dumps({"name": "t", "packs": [entry]}), encoding="utf-8")
        pack_catalog.set_catalogs(self.ws, [str(cat)])
        with self.assertRaises(ValueError):
            pack_catalog.add_from_catalog(self.ws, "hello-pack")
        self.assertFalse((self.ws / "packs" / "hello-pack").exists(), "nothing is copied when the hash does not match")
        entry["sha256"] = good
        cat.write_text(json.dumps({"name": "t", "packs": [entry]}), encoding="utf-8")
        p = pack_catalog.add_from_catalog(self.ws, "hello-pack")
        self.assertEqual(p["id"], "hello-pack")
        self.assertEqual(pack_catalog._norm("https://github.com/o/r/tree/HEAD/packs/x"), pack_catalog._norm("o/r/packs/x"))

    def test_default_catalog_is_official(self):
        import pack_catalog
        self.assertEqual(pack_catalog.catalogs(self.ws), [pack_catalog.OFFICIAL])
        pack_catalog.set_catalogs(self.ws, [])
        self.assertEqual(pack_catalog.catalogs(self.ws), [], "catalogs: [] means no catalog")


    def test_installed_catalog_guide_matches_content_and_prefers_pack_readme(self):
        d = self.ws / "packs" / "focus-timer"
        d.mkdir(parents=True)
        digest = packs.CATALOG_GUIDE_HASHES[d.name]
        source = "dayshirube/packs/packs/focus-timer"
        def read_guide(origin, sha):
            (d / "pack.yaml").write_text(
                f"id: focus-timer\nversion: 1\nsource: {origin}\nsource_sha256: '{sha}'\n", encoding="utf-8")
            return packs.list_packs_in(d, self.ws)["readme"]
        self.assertIn("最初の25分", read_guide(source, digest))
        self.assertEqual(read_guide(source, "0" * 64), "")
        self.assertEqual(read_guide("example/catalog/focus-timer", digest), "")
        (d / "README.md").write_text("# パックに付属する説明", encoding="utf-8")
        self.assertEqual(read_guide(source, digest), "# パックに付属する説明")

    def test_extensions_are_listed_and_toggled(self):
        import extensions
        d = self.ws / "extensions" / "my-look"
        d.mkdir(parents=True)
        (d / "extension.yaml").write_text("id: my-look\nname: 見た目\nstyles: [style.css]\n", encoding="utf-8")
        (d / "style.css").write_text("body{}", encoding="utf-8")
        (d / "README.md").write_text("# 列幅をそろえる\n\n月表示で確認できます。", encoding="utf-8")
        x = {e["id"]: e for e in packs.extension_items(self.ws)}["my-look"]
        self.assertTrue(x["enabled"])
        self.assertEqual(x["kind"], "extension")
        self.assertIn("月表示で確認", x["readme"])
        extensions.set_enabled(self.ws, "my-look", False)
        self.assertFalse({e["id"]: e for e in packs.extension_items(self.ws)}["my-look"]["enabled"])
        self.assertIn("name: 見た目", (d / "extension.yaml").read_text(encoding="utf-8"), "other lines are kept")
        extensions.set_enabled(self.ws, "my-look", True)
        self.assertEqual((d / "extension.yaml").read_text(encoding="utf-8").count("enabled:"), 1)

    def test_local_pack_icon_reaches_cards_and_frame_registration(self):
        d = packs.new_pack(self.ws, "my-board")
        page = (d / "index.html").read_text(encoding="utf-8")
        self.assertLess(page.index("DSUI.loading("), page.index("await "))   # a new pack shows its loading shape before it waits
        manifest = d / "pack.yaml"
        original = manifest.read_text(encoding="utf-8")
        packs.set_enabled(self.ws, "my-board", True, confirm=True)
        for configured, expected in [("M4 12 L20 6 V18 Z", "M4 12 L20 6 V18 Z"), ("<svg/>", ""), ("", "")]:
            with self.subTest(icon=configured):
                manifest.write_text(original.replace('icon: ""', f'icon: "{configured}"'), encoding="utf-8")
                p = self.by_id()["my-board"]
                self.assertEqual(p["icon"], expected)
                self.assertTrue(p["enabled"], "an old pack without an icon still works")
                self.assertIn(f'"icon": "{expected}"', packs.bundle(self.ws, "scripts"))

    def test_new_pack_scaffold_is_valid_and_off(self):
        d = packs.new_pack(self.ws, "my-board", "わたしのボード")
        p = self.by_id()["my-board"]
        self.assertIsNone(p["error"])
        self.assertFalse(p["enabled"])
        self.assertEqual(p["screens"][0]["file"], "index.html")
        self.assertIn("my-board", p["own_skills"])
        with self.assertRaises(ValueError):
            packs.new_pack(self.ws, "learning")


if __name__ == "__main__":
    unittest.main()
