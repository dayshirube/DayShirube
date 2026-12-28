"""release.py の changelog.d/（変更ごとの1ファイル）の取り込み。"""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import release  # noqa: E402


class ReleaseNotesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        d = Path(self.tmp.name)
        self.saved = (release.CHANGELOG, release.FRAGMENTS, release.VERSION_FILE)
        release.CHANGELOG, release.FRAGMENTS, release.VERSION_FILE = d / "CHANGELOG.md", d / "changelog.d", d / "VERSION"
        release.VERSION_FILE.write_text("1.2.3\n", encoding="utf-8")
        release.CHANGELOG.write_text("# 変更履歴\n\n## 1.2.3（2026-12-01）\n- 前からの行\n", encoding="utf-8")
        release.FRAGMENTS.mkdir()
        (release.FRAGMENTS / "README.md").write_text("説明\n", encoding="utf-8")
        (release.FRAGMENTS / "2026-12-05-a.md").write_text("- 古い変更\n", encoding="utf-8")
        (release.FRAGMENTS / "2026-12-06-b.md").write_text("新しい変更\n\n", encoding="utf-8")

    def tearDown(self):
        release.CHANGELOG, release.FRAGMENTS, release.VERSION_FILE = self.saved
        self.tmp.cleanup()

    def test_bump_takes_fragments_newest_first(self):
        head = release.bump("1.3.0")
        self.assertIn("2 行を取り込みました", head)
        t = release.CHANGELOG.read_text(encoding="utf-8")
        self.assertRegex(t, r"## 1\.3\.0（[\d-]+）\n- 新しい変更\n- 古い変更\n\n## 1\.2\.3")
        self.assertEqual([f.name for f in release.FRAGMENTS.iterdir()], ["README.md"])

    def test_notes_into_current_version(self):
        self.assertEqual(release.notes(), 2)
        self.assertIn("## 1.2.3（2026-12-01）\n- 新しい変更\n- 古い変更\n- 前からの行\n", release.CHANGELOG.read_text(encoding="utf-8"))
        self.assertEqual(release.pending(), [])
        self.assertEqual(release.notes(), 0)

    def test_after_a_release_notes_go_under_the_next_version_and_bump_names_it(self):
        saved = release.released
        release.released = lambda v: v == "1.2.3"
        try:
            self.assertEqual(release.notes(), 2)
            t = release.CHANGELOG.read_text(encoding="utf-8")
            self.assertIn("## 次の版（未公開）\n- 新しい変更\n- 古い変更\n\n## 1.2.3（2026-12-01）\n- 前からの行\n", t)
            (release.FRAGMENTS / "2026-12-07-c.md").write_text("- 版の直前の変更\n", encoding="utf-8")
            head = release.bump("1.3.0")
            self.assertIn("1 行を取り込みました", head)
            t = release.CHANGELOG.read_text(encoding="utf-8")
            self.assertNotIn("次の版（未公開）", t)
            self.assertRegex(t, r"## 1\.3\.0（[\d-]+）\n- 版の直前の変更\n- 新しい変更\n- 古い変更\n\n## 1\.2\.3（2026-12-01）\n- 前からの行\n")
        finally:
            release.released = saved

    def test_an_unreleased_version_still_takes_its_notes(self):
        saved = release.released
        release.released = lambda v: False
        try:
            release.notes()
            self.assertNotIn("次の版", release.CHANGELOG.read_text(encoding="utf-8"))
        finally:
            release.released = saved

    def test_build_stops_with_pending(self):
        with self.assertRaisesRegex(ValueError, "取り込んでいない変更が 2 件"):
            release.build()


if __name__ == "__main__":
    unittest.main()
