"""Packs whose skills work in every folder (tools/pack_user_skills.py)."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import pack_user_skills as pus  # noqa: E402
import packs  # noqa: E402
import skill_import  # noqa: E402

SKILLS = {"scoped-commit", "squash-merge-cleanup", "cloud-deploy-verify", "mobile-ui-screen-audit"}


@unittest.skipIf(sys.platform == "win32", "skills are not linked on Windows")
class PackUserSkills(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name).resolve()
        self.ws = root / "ws"
        (self.ws / "data").mkdir(parents=True)
        (self.ws / "AGENTS.md").write_text("# Entry\n", encoding="utf-8")
        self.home = root / "home/.claude/skills"
        self.default = root / "default-home"
        self.default.write_text(f"{self.ws}\n", encoding="utf-8")
        for target, name, value in ((skill_import, "USER_LINKS", (self.home,)), (pus, "DEFAULT_HOME", self.default)):
            p = patch.object(target, name, value)
            p.start()
            self.addCleanup(p.stop)
        packs.initialize_workspace(self.ws)

    def names(self):
        return {p.name for p in self.home.iterdir()} if self.home.is_dir() else set()

    def test_links_follow_the_pack_switch(self):
        self.assertEqual(self.names(), set())
        packs.set_enabled(self.ws, "dev-tools", True)
        self.assertEqual(self.names(), SKILLS)
        self.assertTrue(all((self.home / s / "SKILL.md").is_file() for s in SKILLS))
        packs.set_enabled(self.ws, "dev-tools", False)
        self.assertEqual(self.names(), set())

    def test_other_workspaces_do_not_touch_the_home(self):
        self.default.write_text("/somewhere/else\n", encoding="utf-8")
        packs.set_enabled(self.ws, "dev-tools", True)
        self.assertEqual(self.names(), set())

    def test_the_users_own_skills_win(self):
        own = self.home / "scoped-commit"
        own.mkdir(parents=True)
        (own / "SKILL.md").write_text("mine", encoding="utf-8")
        imported = self.ws / "skills-user/squash-merge-cleanup"
        imported.mkdir(parents=True)
        (imported / "SKILL.md").write_text("mine", encoding="utf-8")
        (self.home / "squash-merge-cleanup").symlink_to(imported)
        packs.set_enabled(self.ws, "dev-tools", True)
        self.assertEqual((self.home / "squash-merge-cleanup").resolve(), imported)
        packs.set_enabled(self.ws, "dev-tools", False)
        self.assertEqual(self.names(), {"scoped-commit", "squash-merge-cleanup"})
        self.assertEqual((own / "SKILL.md").read_text(encoding="utf-8"), "mine")

    def test_links_of_another_app_copy_are_replaced(self):
        self.home.mkdir(parents=True)
        (self.home / "scoped-commit").symlink_to("/old/app/packs/dev-tools/skills/scoped-commit")
        packs.set_enabled(self.ws, "dev-tools", True)
        self.assertEqual((self.home / "scoped-commit").resolve(), CORE / "packs/dev-tools/skills/scoped-commit")


class TrendCheck(unittest.TestCase):
    def test_the_trend_pack_brings_its_edition_check(self):
        import harness
        with tempfile.TemporaryDirectory() as folder:
            ws = Path(folder)
            (ws / "data").mkdir()
            (ws / "AGENTS.md").write_text("# Entry\n", encoding="utf-8")
            packs.initialize_workspace(ws)
            runs = lambda: [x["run"] for x in harness.load(ws)["after_edit"]]  # noqa: E731
            self.assertFalse(any("trends check" in r for r in runs()))
            packs.set_enabled(ws, "trend-watch", True)
            self.assertTrue(any("trends check" in r for r in runs()))


if __name__ == "__main__":
    unittest.main()
