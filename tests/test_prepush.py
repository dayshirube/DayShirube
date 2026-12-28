"""tools/prepush.py: changelog.d/ のまとめと、push の前の二重チェック。"""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import prepush  # noqa: E402
import release  # noqa: E402


def git(cwd, *a):
    return subprocess.run(["git", "-C", str(cwd), "-c", "user.name=tester-person", "-c", "user.email=tester@example.com", *a],
                          capture_output=True, text=True, check=True).stdout


class Prepush(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = Path(self.tmp.name) / "repo"
        self.d.mkdir()
        git(self.d, "init", "-q", "-b", "main")
        git(self.d, "config", "user.name", "tester-person")
        git(self.d, "config", "user.email", "tester@example.com")
        (self.d / "VERSION").write_text("1.2.3\n", encoding="utf-8")
        (self.d / "CHANGELOG.md").write_text("# 変更履歴\n\n## 1.2.3（2026-12-01）\n- 前の行\n", encoding="utf-8")
        (self.d / "changelog.d").mkdir()
        (self.d / "changelog.d/README.md").write_text("説明\n", encoding="utf-8")
        git(self.d, "add", "-A")
        git(self.d, "commit", "-q", "-m", "base")
        git(self.d, "tag", "base")
        self.saved = (prepush.APP, release.APP, release.CHANGELOG, release.FRAGMENTS, release.VERSION_FILE)
        prepush.APP = release.APP = self.d
        release.CHANGELOG, release.FRAGMENTS, release.VERSION_FILE = self.d / "CHANGELOG.md", self.d / "changelog.d", self.d / "VERSION"

    def tearDown(self):
        prepush.APP, release.APP, release.CHANGELOG, release.FRAGMENTS, release.VERSION_FILE = self.saved
        self.tmp.cleanup()

    def commit(self, name, text):
        (self.d / name).write_text(text, encoding="utf-8")
        git(self.d, "add", "-A")
        git(self.d, "commit", "-q", "-m", "c")

    def test_personal_info_found_and_placeholders_pass(self):
        self.commit("a.md", "例: /Users/<user>/x と /home/user/y と me@example.com と noreply@anthropic.com\n")
        self.assertEqual(prepush.personal_info("base"), [])
        # 本物らしい値は、この検査自身に拾われないよう、その場で組み立てる
        self.commit("b.md", "場所は /Users/" + "tanaka-real/Documents と /home/" + "hanako/x。連絡 real.person" + "@corp.test\n")
        hits = prepush.personal_info("base")
        self.assertEqual(len(hits), 1)
        self.assertIn("/Users/" + "tanaka-real", hits[0])
        self.assertIn("real.person" + "@corp.test", hits[0])
        self.assertIn("b.md:1", hits[0])

    def test_only_reserved_hosts_pass_as_example_addresses(self):
        for address in ("user@host.example.org", "a@b.c.example.com", "example.org@127.0.0.1", "user@git.example"):
            self.assertTrue(prepush.SAFE_EMAIL.search(address), address)
        # Joined here so that this check does not find them in this file.
        for name, host in (("real", "notexample.org"), ("real", "example.org.corp.test"), ("real", "my-example.com"), ("real", "corp.my-example"), ("real", "git.example.test"),
                           ("real", "127.0.0.1"), ("example.org", "127.0.0.10"), ("example.org", "corp.test")):
            self.assertFalse(prepush.SAFE_EMAIL.search(f"{name}@{host}"), (name, host))

    def test_identity_from_git_config_is_found(self):
        self.commit("c.md", "作った人は tester-person です\n")
        self.assertTrue(any("tester-person" in h for h in prepush.personal_info("base")))

    def test_personal_info_removed_later_is_still_found(self):
        self.commit("d.md", "see /Users/" + "tanaka-real/x\n")
        self.commit("d.md", "see ~/x\n")
        hits = prepush.personal_info("base")
        self.assertEqual(len(hits), 1)
        self.assertIn(git(self.d, "rev-parse", "--short", "HEAD~1").strip(), hits[0])

    def test_private_path_removed_later_is_still_found(self):
        (self.d / "packs/mine").mkdir(parents=True)
        self.commit("packs/mine/a.js", "x\n")
        self.assertEqual(prepush.private_paths("base"), [])   # nothing is configured
        git(self.d, "config", "--add", "dayshirube.privatePath", "packs/mine")
        git(self.d, "rm", "-q", "-r", "packs/mine")
        git(self.d, "commit", "-q", "-m", "drop")
        self.commit("other.md", "y\n")
        hits = prepush.private_paths("base")
        self.assertEqual(len(hits), 2)   # the commit that added it and the one that removed it
        git(self.d, "tag", "-f", "base")
        self.assertEqual(prepush.private_paths("base"), [])

    def test_fold_commits_only_clean_tracked_fragments(self):
        self.commit("changelog.d/2026-12-05-a.md", "- 変更A\n")
        (self.d / "changelog.d/2026-12-06-wip.md").write_text("- 書きかけ\n", encoding="utf-8")   # 未コミット
        notes, problems = prepush.fold()
        self.assertEqual(problems, [])
        self.assertTrue(any("2026-12-06-wip.md" in n for n in notes))
        self.assertIn("## 1.2.3（2026-12-01）\n- 変更A\n- 前の行\n", (self.d / "CHANGELOG.md").read_text(encoding="utf-8"))
        self.assertFalse((self.d / "changelog.d/2026-12-05-a.md").exists())
        self.assertTrue((self.d / "changelog.d/2026-12-06-wip.md").exists())
        self.assertIn("Collect changelog entries", git(self.d, "log", "-1", "--format=%s"))
        self.assertEqual(git(self.d, "status", "--porcelain").strip(), "?? changelog.d/2026-12-06-wip.md")

    def test_fold_after_a_release_goes_under_the_next_version(self):
        git(self.d, "tag", "v1.2.3")   # 1.2.3 has been published
        self.commit("changelog.d/2026-12-28-a.md", "- 公開のあとの変更\n")
        notes, problems = prepush.fold()
        self.assertEqual(problems, [])
        t = (self.d / "CHANGELOG.md").read_text(encoding="utf-8")
        self.assertIn("## 次の版（未公開）\n- 公開のあとの変更\n\n## 1.2.3（2026-12-01）\n- 前の行\n", t,
                      "the published version's section is left as it was")
        self.commit("changelog.d/2026-12-29-b.md", "- もう1つ\n")
        prepush.fold()
        t = (self.d / "CHANGELOG.md").read_text(encoding="utf-8")
        self.assertEqual(t.count("## 次の版（未公開）"), 1)
        self.assertIn("## 次の版（未公開）\n- もう1つ\n- 公開のあとの変更\n", t)

    def test_fold_stops_on_bad_format_and_duplicate(self):
        self.commit("changelog.d/2026-12-05-a.md", "書式が違う\n- 前の行\n")
        notes, problems = prepush.fold()
        self.assertEqual(len(problems), 1)
        self.assertIn("「- 」で始まっていません", problems[0])
        self.assertIn("すでにある行", problems[0])
        self.assertTrue((self.d / "changelog.d/2026-12-05-a.md").exists())

    def test_fold_stops_when_changelog_is_dirty(self):
        self.commit("changelog.d/2026-12-05-a.md", "- 変更A\n")
        (self.d / "CHANGELOG.md").write_text("手で変えた\n", encoding="utf-8")
        _, problems = prepush.fold()
        self.assertIn("未コミットの変更", problems[0])

    def test_a_commit_made_during_the_checks_is_not_pushed(self):
        import contextlib
        import io
        from unittest.mock import patch
        remote = Path(self.tmp.name) / "remote.git"
        git(self.d, "init", "-q", "--bare", str(remote))
        git(self.d, "remote", "add", "origin", str(remote))
        git(self.d, "push", "-q", "-u", "origin", "main")
        self.commit("checked.md", "checked\n")
        checked = git(self.d, "rev-parse", "HEAD").strip()

        def tests():
            self.commit("later.md", "later\n")
            return []

        out = io.StringIO()
        with patch.object(prepush, "syntax", return_value=[]), patch.object(prepush, "unit_tests", tests), contextlib.redirect_stdout(out):
            self.assertEqual(prepush.run(push=True), 0)
        self.assertEqual(git(remote, "rev-parse", "main").strip(), checked)
        self.assertIn("1 件は送りません", out.getvalue())

    def test_a_failing_node_test_blocks_the_push_unless_tests_are_left_out(self):
        import contextlib
        import io
        from unittest.mock import patch
        remote = Path(self.tmp.name) / "remote.git"
        git(self.d, "init", "-q", "--bare", str(remote))
        git(self.d, "remote", "add", "origin", str(remote))
        git(self.d, "push", "-q", "-u", "origin", "main")
        with patch.object(prepush, "syntax", return_value=[]), patch.object(prepush, "unit_tests", return_value=[]), \
             patch.object(prepush, "node_tests", return_value=["x.test.cjs: broken"]), contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(prepush.run(), 1)
            self.assertIn("✗ Node の試験\n    x.test.cjs: broken", out.getvalue())
            self.assertEqual(prepush.run(tests=False), 0)

    def test_find_node_outside_path_prefers_newest_nvm(self):
        """PATH に node が無くても、nvm の中の新しい版を使う（版の数字で比べる。v9 より v22）。無ければ None。"""
        from unittest import mock
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            for v in ("v9.11.2", "v22.1.0", "v18.20.0"):
                node = home / ".nvm" / "versions" / "node" / v / "bin" / "node"
                node.parent.mkdir(parents=True)
                node.write_text("#!/bin/sh\n")
                node.chmod(0o755)
            with mock.patch.object(prepush.shutil, "which", return_value=None), \
                 mock.patch.object(prepush.Path, "home", return_value=home), \
                 mock.patch.object(prepush.sys, "platform", "linux"), \
                 mock.patch.object(prepush.Path, "is_file", lambda p: "/.nvm/" in str(p) and p.exists()):
                self.assertIn("v22.1.0", prepush.find_node())
                for node in (home / ".nvm" / "versions" / "node").glob("*/bin/node"):
                    node.unlink()
                self.assertIsNone(prepush.find_node())

if __name__ == "__main__":
    unittest.main()


class SandboxedTests(unittest.TestCase):
    """Inside a command sandbox the tests that need ports are skipped, so the check must not pass there."""

    def test_passing_tests_inside_the_sandbox_do_not_pass_the_check(self):
        from unittest.mock import patch
        done = subprocess.CompletedProcess([], 0, "", "OK (skipped=3)")
        with patch.object(prepush, "can_listen", return_value=False), patch.object(prepush.subprocess, "run", return_value=done):
            self.assertIn("--push", prepush.unit_tests()[0])
        with patch.object(prepush, "can_listen", return_value=True), patch.object(prepush.subprocess, "run", return_value=done):
            self.assertEqual(prepush.unit_tests(), [])

    def test_unit_tests_run_against_a_new_workspace(self):
        import os
        from unittest.mock import patch
        seen = {}

        def run(cmd, **kwargs):
            home = Path(kwargs["env"]["BRIDGE_HOME"])
            seen.update(home=home, ready=(home / "data/profile.yaml").is_file())
            return subprocess.CompletedProcess(cmd, 0, "", "OK")

        with tempfile.TemporaryDirectory() as own, patch.dict(os.environ, BRIDGE_HOME=own), \
             patch.object(prepush, "can_listen", return_value=True), patch.object(prepush.subprocess, "run", run):
            self.assertEqual(prepush.unit_tests(), [])
            self.assertNotEqual(seen["home"], Path(own))
        self.assertTrue(seen["ready"])
        self.assertFalse(seen["home"].exists())


@unittest.skipUnless(prepush.find_node(), "node is not installed")
class NodeTests(unittest.TestCase):
    def check(self, **files):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "tests").mkdir()
            for name, text in files.items():
                (Path(tmp) / "tests" / f"{name}.test.cjs").write_text(text, encoding="utf-8")
            with patch.object(prepush, "APP", Path(tmp)):
                return prepush.node_tests()

    def test_a_failing_node_test_stops_the_push_with_its_reason(self):
        found = self.check(good="", bad="require('node:test').test('x', () => { missing(); });")
        self.assertEqual(len(found), 2)
        self.assertIn("bad.test.cjs: ", found[0])
        self.assertIn("missing is not defined", found[0])
        self.assertEqual(self.check(good=""), [])

    def test_a_pc_without_node_skips_them_and_says_so(self):
        import contextlib
        import io
        from unittest.mock import patch
        out = io.StringIO()
        with patch.object(prepush, "find_node", return_value=None), contextlib.redirect_stdout(out):
            self.assertEqual(self.check(bad="throw 1"), [])
        self.assertIn("Node", out.getvalue())


class ScratchReads(unittest.TestCase):
    def test_chat_reads_its_own_scratch_and_saved_output_only(self):
        import claude_scratch
        settings = {"permissions": {"allow": ["Bash(ls *)"]}}
        claude_scratch.add(settings, {"CLAUDE_CONFIG_DIR": "/home/someone/.claude"})
        claude_scratch.add(settings, {"CLAUDE_CONFIG_DIR": "/home/someone/.claude"})
        allow = settings["permissions"]["allow"]
        self.assertEqual(len(allow), len(set(allow)))
        self.assertIn("Read(//home/someone/.claude/projects/**/tool-results/**)", allow)
        self.assertTrue(all(r.startswith(("Read(", "Bash(ls")) for r in allow))
