"""A new workspace starts in the Mac's language; existing workspaces keep theirs."""
import contextlib
import io
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import setup


class InitialLanguageTest(unittest.TestCase):
    def language(self, stdout="", code=0, platform="darwin", error=None):
        done = subprocess.CompletedProcess([], code, stdout=stdout, stderr="")
        with mock.patch.object(setup.sys, "platform", platform), \
                mock.patch.object(setup.subprocess, "run", return_value=done, side_effect=error) as run:
            value = setup.initial_language("ja")
        self.assertEqual(run.called, platform == "darwin")
        return value

    def test_first_system_language_decides(self):
        self.assertEqual(self.language('(\n    "ja-JP",\n    "en-JP"\n)\n'), "ja")
        self.assertEqual(self.language('(\n    "en-JP",\n    "ja-JP"\n)\n'), "en")
        self.assertEqual(self.language("(\n    en,\n    ja\n)\n"), "en")
        self.assertEqual(self.language('(\n    "fr-FR",\n    "ja-JP"\n)\n'), "en")

    def test_unreadable_setting_and_other_systems_keep_the_template(self):
        self.assertEqual(self.language(code=1), "ja")
        self.assertEqual(self.language("(\n)\n"), "ja")
        self.assertEqual(self.language(error=subprocess.TimeoutExpired("defaults", 10)), "ja")
        self.assertEqual(self.language("en", platform="linux"), "ja")

    @unittest.skipIf(sys.platform == "win32", "POSIX setup")
    def test_only_a_new_workspace_is_changed(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp) / "workspace"
            ui = ws / "data" / "ui.yaml"
            # Registration and links touch the home folder, so they are left out.
            stubs = {name: mock.DEFAULT for name in ("install_global_hook", "install_codex_note", "link_skills",
                                                     "_register_workspace", "_show_workspace")}

            def run(language):
                with mock.patch.multiple(setup, **stubs) as patched, \
                        mock.patch.object(setup, "initial_language", return_value=language), \
                        mock.patch.object(setup.Path, "home", return_value=Path(tmp) / "home"), \
                        mock.patch.object(setup.sys, "argv", ["setup.py", str(ws), "--keep-default"]), \
                        contextlib.redirect_stdout(io.StringIO()):
                    for name in ("install_global_hook", "install_codex_note"):
                        patched[name].return_value = ""
                    for name in ("link_skills", "_register_workspace"):
                        patched[name].return_value = []
                    setup.main()
                return yaml.safe_load(ui.read_text(encoding="utf-8"))["language"]

            self.assertEqual(run("en"), "en")
            misc = yaml.safe_load((ws / "data" / "projects" / "misc.yaml").read_text(encoding="utf-8"))
            self.assertEqual((misc["id"], misc["name"], misc["short"]), ("misc", "Other and admin", "Admin"))
            self.assertNotRegex(misc["goal"], "[ぁ-んァ-ヶ一-龥]")
            self.assertEqual(run("ja"), "en")


if __name__ == "__main__":
    unittest.main()
