import datetime as dt
import json
from pathlib import Path, PurePosixPath, PureWindowsPath
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli_updates as cu
import codex_setup
import notification_history as history

NOW = dt.datetime(2026, 12, 20, tzinfo=dt.timezone.utc)


def published(latest, stable=None, **days):
    dates = {v.replace("_", ".").lstrip("v"): (NOW - dt.timedelta(days=d)).isoformat().replace("+00:00", "Z") for v, d in days.items()}
    return {"latest": latest, "stable": stable, "dates": dates}


class PlanTest(unittest.TestCase):
    def plan(self, agent, path, kind=PurePosixPath):
        with patch.object(codex_setup, "is_managed", return_value=False), patch.object(cu.shutil, "which", return_value="/x/npm"):
            return cu.plan(agent, str(path), kind(path))

    def test_desktop_apps_are_opened(self):
        claude = self.plan("claude", "/Users/user/Library/Application Support/Claude/claude-code/2.1.353/ab/claude.app/Contents/MacOS/claude")
        self.assertEqual((claude["method"], claude["app"]), ("app", "Claude"))
        codex = self.plan("codex", "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex")
        self.assertEqual((codex["app"], codex["argv"][-1]), ("ChatGPT", "/Applications/ChatGPT.app"))

    def test_package_managers_update_their_own_copy(self):
        self.assertEqual(self.plan("claude", "/opt/homebrew/Caskroom/claude-code@latest/2.1.300/claude")["argv"],
                         ["/opt/homebrew/bin/brew", "upgrade", "--cask", "claude-code@latest"])
        self.assertEqual(self.plan("codex", "/opt/homebrew/Cellar/codex/0.170.0/bin/codex")["argv"],
                         ["/opt/homebrew/bin/brew", "upgrade", "codex"])
        self.assertEqual(self.plan("codex", "/home/user/.nvm/versions/node/v22/lib/node_modules/@openai/codex/bin/codex.js")["argv"],
                         ["/x/npm", "install", "-g", "--prefix", "/home/user/.nvm/versions/node/v22", "@openai/codex@latest"])
        win = self.plan("claude", r"C:\Users\a\AppData\Roaming\npm\node_modules\@anthropic-ai\claude-code\bin\claude.exe", PureWindowsPath)
        self.assertEqual(win["argv"][4], r"C:\Users\a\AppData\Roaming\npm")
        self.assertEqual(self.plan("claude", r"C:\Users\a\AppData\Local\Microsoft\WinGet\Links\claude.exe", PureWindowsPath)["method"], "winget")

    def test_native_install_updates_itself(self):
        self.assertEqual(self.plan("claude", "/home/user/.local/share/claude/versions/2.1.300")["argv"][1:], ["update"])
        self.assertEqual(self.plan("antigravity", "/home/user/.local/bin/agy")["argv"], ["/home/user/.local/bin/agy", "update"])


class CompareTest(unittest.TestCase):
    def compare(self, version, data, method="self", agent="claude", **how):
        return cu.compare(agent, version, {"method": method, **how}, data, NOW)

    def test_speaks_up_only_after_a_week_behind(self):
        fresh = self.compare("2.1.350", published("2.1.353", v2_1_350=12, v2_1_351=3, v2_1_353=1))
        self.assertEqual((fresh["newer"], fresh["behind"]), (True, False))
        # The newest release is a day old, but the installed one was replaced eight days ago.
        late = self.compare("2.1.350", published("2.1.353", v2_1_350=12, v2_1_351=8, v2_1_353=1))
        self.assertTrue(late["behind"])

    def test_too_old_for_dayshirube_even_when_offline(self):
        row = self.compare("2.1.100", {})
        self.assertTrue(row["required"] and row["behind"])
        self.assertFalse(self.compare(None, {})["required"])

    def test_stable_cask_is_compared_with_stable(self):
        data = published("2.1.353", "2.1.340", v2_1_340=20, v2_1_353=10)
        self.assertFalse(self.compare("2.1.340", data, "brew", cask="claude-code")["newer"])
        self.assertTrue(self.compare("2.1.340", data, "brew", cask="claude-code@latest")["behind"])

    def test_prerelease_in_desktop_app_counts_as_its_release(self):
        data = published("0.179.0", v0_179_0=30)
        self.assertFalse(self.compare("0.179.0-alpha.5.1", data, "app", "codex")["newer"])
        self.assertTrue(self.compare("0.179.0-alpha.5.1", data, "self", "codex")["newer"])

    def test_managed_codex_follows_the_verified_version(self):
        data = published("9.0.0", v9_0_0=30)
        self.assertFalse(self.compare(codex_setup.PINNED, data, "managed", "codex")["newer"])
        self.assertTrue(self.compare("0.1.0", data, "managed", "codex")["behind"])

    def test_releases_skip_prereleases_and_withdrawn(self):
        stamp = NOW.isoformat().replace("+00:00", "Z")
        meta = {"dist-tags": {"latest": "1.0.2"}, "versions": {"1.0.1": {"deprecated": "bad"}, "1.0.2": {}, "1.0.3-beta.1": {}},
                "time": {"1.0.1": stamp, "1.0.2": stamp, "1.0.3-beta.1": stamp}}
        self.assertEqual(list(cu.releases(meta, NOW)["dates"]), ["1.0.2"])


class RunTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.exe = self.folder / "claude"
        self.write("2.1.330")
        cu._JOBS.clear()
        self.addCleanup(cu._JOBS.clear)
        find = patch.object(cu, "find_bin", side_effect=lambda agent: str(self.exe) if agent == "claude" else None)
        find.start()
        self.addCleanup(find.stop)

    def write(self, version, update="exit 0"):
        self.exe.write_text(f'#!/bin/sh\nif [ "$1" = update ]; then\n{update}\nfi\necho "{version} (Claude Code)"\n')
        self.exe.chmod(0o755)

    def finish(self, running=()):
        cu.start(self.folder, "claude", running)
        deadline = time.time() + 10
        while (row := cu.status(self.folder, "claude"))["job"]["state"] == "running" and time.time() < deadline:
            time.sleep(0.02)
        return row

    def test_update_reports_the_new_version(self):
        self.write("2.1.330", f"sed -i.bak s/2.1.330/2.1.353/ '{self.exe}'; exit 0")
        row = self.finish()
        self.assertEqual((row["job"]["state"], row["job"]["from"], row["job"]["to"], row["version"]), ("done", "2.1.330", "2.1.353", "2.1.353"))

    def test_failure_keeps_the_reason_and_command(self):
        self.write("2.1.330", "echo 'permission denied' >&2; exit 1")
        job = self.finish()["job"]
        self.assertEqual((job["state"], job["error"]), ("failed", "permission denied"))
        self.assertIn("update", job["command"])
        self.write("2.1.3531")   # updated by hand afterwards
        self.assertIsNone(cu.status(self.folder, "claude")["job"])

    def test_unchanged_version_is_not_reported_as_updated(self):
        self.assertEqual(self.finish()["job"]["state"], "unchanged")

    def test_waits_for_chats_that_use_the_cli(self):
        with self.assertRaises(ValueError):
            cu.start(self.folder, "claude", ["claude-" + "a" * 32])
        self.assertEqual(self.finish(["codex"])["job"]["state"], "unchanged")
        self.assertTrue(cu.uses_cli("codex", "bridge-ai"))

    def test_update_all_checks_first_and_skips_what_is_current(self):
        def check(folder):
            (folder / "cli_updates.json").write_text(json.dumps({"packages": {"claude": {"latest": "2.1.353", "dates": {}}}}))
            return True
        with patch.object(cu, "check", side_effect=check), patch.object(cu, "start") as start:
            result = cu.start_all(self.folder)
            self.assertEqual((result["checked"], result["started"], result["refused"]), (True, ["claude"], {}))
            self.write("2.1.353")
            start.reset_mock()
            self.assertEqual(cu.start_all(self.folder)["started"], [])
            start.assert_not_called()

    def test_update_all_reports_a_cli_in_use_and_goes_on(self):
        for name in ("codex", "antigravity"):
            (self.folder / name).write_text('#!/bin/sh\necho 1.0.0\n')
            (self.folder / name).chmod(0o755)
        (self.folder / "cli_updates.json").write_text(json.dumps(
            {"packages": {a: {"latest": "9.0.0", "dates": {}} for a in ("claude", "codex")}}))
        with patch.object(cu, "find_bin", side_effect=lambda agent: str(self.folder / agent)), \
                patch.object(cu, "check", return_value=False), patch.object(cu, "_run_update", return_value=""):
            result = cu.start_all(self.folder, ["claude"])
            self.assertEqual((result["checked"], result["started"], list(result["refused"])), (False, ["codex", "antigravity"], ["claude"]))
            deadline = time.time() + 10
            while any(cu._JOBS[a]["state"] == "running" for a in result["started"]) and time.time() < deadline:
                time.sleep(0.02)

    def test_one_notice_per_installed_version(self):
        row = {"behind": True, "required": False, "version": "2.1.330", "latest": "2.1.350", "minimum": "2.1.319"}
        cu.notify(self.folder, {"claude": row})
        cu.notify(self.folder, {"claude": {**row, "latest": "2.1.353"}})
        item, = history.status(self.folder)["items"]
        self.assertEqual((item["kind"], item["title"], item["link"]), ("cli-update", "Claude Code 2.1.330 → 2.1.350", "claude"))

    def test_offline_check_keeps_the_last_result_and_retries(self):
        import deps
        with patch.object(deps, "npm_meta", return_value={"dist-tags": {"latest": "2.1.353"}}):
            self.assertTrue(cu.check(self.folder))
        with patch.object(deps, "npm_meta", side_effect=OSError("offline")):
            self.assertFalse(cu.check(self.folder))
        self.assertEqual(cu.load(self.folder)["packages"]["claude"]["latest"], "2.1.353")


if __name__ == "__main__":
    unittest.main()
