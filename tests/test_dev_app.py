"""DayShirube Dev must stay apart from the released app, the everyday workspace and the user-wide settings."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import autostart_mac
import dev_app
import yaml

PYTHONPATH = str(Path(yaml.__file__).resolve().parents[1])


class DevAppTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.home = self.tmp / "dev"

    def test_launcher_starts_the_checkout_and_drops_from_app(self):
        workspace = self.tmp / "workspace"
        (workspace / "data").mkdir(parents=True)
        (workspace / "data/profile.yaml").write_text("{}\n")
        core = self.tmp / "core"
        (core / "tools").mkdir(parents=True)
        (core / "tools/first_run.py").write_text("import os, sys\nprint(sys.argv[1:], os.environ.get('BRIDGE_HOME'), os.environ['BRIDGE_REMOTE_PORT'])\n")
        script = self.tmp / "launcher.py"
        with patch.object(dev_app, "CORE", core):
            script.write_text(dev_app.launcher(workspace))
        env = {**os.environ, "BRIDGE_HOME": "/everyday"}
        out = subprocess.run([sys.executable, str(script), "--from-app", "--window"], env=env, capture_output=True, text=True).stdout.strip()
        self.assertEqual(out, f"{['--window', '--workspace', str(workspace), '--port', '8771', '--detach', '--app']} None 8772")

        shutil.rmtree(workspace)
        r = subprocess.run([sys.executable, str(script)], env=env, capture_output=True, text=True)
        self.assertEqual(r.returncode, 1)
        self.assertTrue(r.stdout.startswith("DAYSHIRUBE_ERROR="))

    def test_refuses_the_checkout_and_the_everyday_workspace(self):
        everyday = self.tmp / "everyday"
        with patch.dict(os.environ, {"BRIDGE_HOME": str(everyday)}):
            for home in (ROOT, ROOT / "x", everyday, everyday / "x", self.tmp):
                with self.assertRaises(SystemExit):
                    dev_app._outside_everyday_data(home)
            dev_app._outside_everyday_data(self.home)

    def test_reset_replaces_only_its_own_folder(self):
        self.home.mkdir()
        (self.home / "mine.txt").write_text("keep")
        with patch.object(dev_app, "make_data") as make:
            with self.assertRaises(SystemExit):
                dev_app.reset(self.home)
            make.assert_not_called()
            self.assertTrue((self.home / "mine.txt").exists())
            (self.home / dev_app.MARK).write_text("")
            dev_app.reset(self.home)
            make.assert_called_once()
        self.assertTrue((self.tmp / "dev.previous/mine.txt").exists())

    @unittest.skipUnless(shutil.which("node") and sys.platform != "win32", "needs Node.js")
    def test_sample_data_leaves_user_wide_settings_alone(self):
        user = self.tmp / "user"
        user.mkdir()
        with patch.dict(os.environ, {"HOME": str(user), "PYTHONPATH": PYTHONPATH, "PYTHONDONTWRITEBYTECODE": "1"}):
            ws = dev_app.make_data(self.home)
        self.assertEqual([p.name for p in user.iterdir() if p.name != "Library"], [])
        self.assertTrue((ws / "tools").is_symlink())
        self.assertIn("WEB-1", (ws / "data/projects/web.yaml").read_text())
        self.assertEqual(yaml.safe_load((ws / "data/folders.yaml").read_text())["folders"][0]["path"], str(self.home / "work"))

    def test_stop_ends_only_the_jobs_of_this_workspace(self):
        name = autostart_mac.session_label(self.home, 8771)
        calls = []

        def launchctl(*args):
            calls.append(args)
            listed = f"1\t0\t{name}\n2\t0\t{name}.42\n3\t0\tcom.dayshirube.serve\n4\t0\tcom.dayshirube.serve.8771.session.other\n"
            return subprocess.CompletedProcess(args, 0, listed if args[0] == "list" else "", "")

        with patch.object(autostart_mac, "_launchctl", launchctl):
            self.assertTrue(autostart_mac.stop_session(self.home, 8771))
        self.assertEqual([a[1].rsplit("/", 1)[1] for a in calls[1:]], [name, f"{name}.42"])


if __name__ == "__main__":
    unittest.main()
