"""Where the install came from, and how Getting started orders the AI suggestions by it."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import install_channel
import onboarding


class Detect(unittest.TestCase):
    def test_app_and_source(self):
        self.assertEqual(install_channel.detect("/Applications/DayShirube.app/Contents/Resources/python/bin/python3", "darwin"), "app")
        self.assertEqual(install_channel.detect(r"C:\Program Files\DayShirube\python\python.exe", "win32"), "app")
        self.assertEqual(install_channel.detect("/opt/homebrew/bin/python3", "darwin"), "github")
        self.assertEqual(install_channel.detect("/usr/bin/python3", "linux"), "github")


class Record(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.ws = Path(temp.name)

    def test_first_channel_is_kept(self):
        with patch.object(install_channel, "detect", return_value="app"):
            first = install_channel.get(self.ws)
        self.assertEqual(first["channel"], "app")
        with patch.object(install_channel, "detect", return_value="github"):
            self.assertEqual(install_channel.get(self.ws), first)

    def test_broken_record_is_written_again(self):
        path = self.ws / ".bridge" / "install.json"
        path.parent.mkdir()
        path.write_text('{"channel": "nowhere"}', encoding="utf-8")
        with patch.object(install_channel, "detect", return_value="github"):
            self.assertEqual(install_channel.get(self.ws)["channel"], "github")
        self.assertEqual(json.loads(path.read_text(encoding="utf-8"))["channel"], "github")


class Order(unittest.TestCase):
    def paths(self, channel, language="ja"):
        ctx = {"profile": {}, "projects": [], "work_folders": [], "doc_folders": [], "agents": [], "ws": "", "core": "", "channel": channel}
        return onboarding.steps(ctx, language=language)[0]["paths"]

    def test_app_suggests_dayshirube_ai_first(self):
        paths = self.paths("app")
        self.assertEqual([p["id"] for p in paths], ["dayshirube", "own"])
        self.assertEqual(paths[0]["recommended"], "おすすめ")
        self.assertNotIn("recommended", paths[1])

    def test_source_suggests_own_ai_first(self):
        paths = self.paths("github", "en")
        self.assertEqual([p["id"] for p in paths], ["own", "dayshirube"])
        self.assertEqual(paths[0]["recommended"], "Suggested")

    def test_unknown_keeps_the_order_without_a_suggestion(self):
        paths = self.paths(None)
        self.assertEqual([p["id"] for p in paths], ["own", "dayshirube"])
        self.assertFalse(any("recommended" in p for p in paths))


if __name__ == "__main__":
    unittest.main()
