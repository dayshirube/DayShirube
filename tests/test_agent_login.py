import sys
import unittest
from pathlib import Path
import shlex
import subprocess
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import agent_login


class AgentLoginTest(unittest.TestCase):
    def setUp(self):
        patches = (
            mock.patch.object(agent_login, "_PROCESSES", {}),
            mock.patch.object(sys, "platform", "win32"),
            mock.patch.object(agent_login.subprocess, "CREATE_NEW_CONSOLE", 16, create=True),
        )
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)

    def test_opens_known_login_commands_in_a_windows_console(self):
        cases = [
            ("claude", "claude_setup.find_bin", ["auth", "login"]),
            ("codex", "agents.Codex.bin", ["login"]),
            ("antigravity", "agents.Antigravity.bin", []),
        ]
        for agent, finder, args in cases:
            with self.subTest(agent=agent):
                exe = str(Path.home() / "CLI Tools" / f"{agent}.exe")
                with mock.patch(finder, return_value=exe), mock.patch.object(agent_login.subprocess, "Popen") as launch:
                    launch.return_value.poll.return_value = None
                    self.assertEqual(agent_login.open_login(agent), {"ok": True})
                    self.assertEqual(agent_login.open_login(agent), {"ok": True})
                    launch.assert_called_once_with([exe, *args], cwd=Path.home(), creationflags=16)
                    launch.return_value.poll.return_value = 0
                    agent_login.open_login(agent)
                    self.assertEqual(launch.call_count, 2)

    def test_rejects_unknown_agents_and_shell_wrappers(self):
        wrapper = str(Path.home() / "CLI Tools" / "codex.cmd")
        with mock.patch("agents.Codex.bin", return_value=wrapper), mock.patch.object(agent_login.subprocess, "Popen") as launch:
            with self.assertRaises(ValueError):
                agent_login.open_login("unknown")
            with self.assertRaises(ValueError):
                agent_login.open_login("codex")
            launch.assert_not_called()

    def test_mac_opens_a_private_terminal_script_for_the_resolved_cli(self):
        exe = str(Path.home() / "CLI Tools" / "App's CLI" / "codex")
        scripts = []

        def launch_terminal(argv, **kwargs):
            self.assertEqual(argv[:3], ["/usr/bin/open", "-b", "com.apple.Terminal"])
            script = Path(argv[3])
            scripts.append(script)
            self.assertEqual(script.stat().st_mode & 0o777, 0o700)
            self.assertEqual(shlex.split(script.read_text().splitlines()[-1]), ["exec", exe, "login"])
            return subprocess.CompletedProcess(argv, 0)

        def clean_up():
            for script in scripts:
                script.unlink(missing_ok=True)
                script.parent.rmdir()

        self.addCleanup(clean_up)
        with (mock.patch.object(sys, "platform", "darwin"),
              mock.patch("agents.Codex.bin", return_value=exe),
              mock.patch.object(agent_login.subprocess, "run", side_effect=launch_terminal)):
            self.assertEqual(agent_login.open_login("codex"), {"ok": True})
        self.assertEqual(len(scripts), 1)
