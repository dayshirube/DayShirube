import base64
import os
import sys
import tempfile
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
                    launch.return_value.wait.side_effect = subprocess.TimeoutExpired(exe, 0.6)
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

    def test_reports_a_windows_cli_that_exits_before_sign_in(self):
        exe = str(Path.home() / "CLI Tools" / "codex.exe")
        with mock.patch("agents.Codex.bin", return_value=exe), mock.patch.object(agent_login.subprocess, "Popen") as launch:
            launch.return_value.wait.return_value = 1
            with self.assertRaises(OSError):
                agent_login.open_login("codex")

    @unittest.skipIf(sys.platform == "win32", "WSL launch is initiated from Linux")
    def test_wsl_launches_the_resolved_cli_in_the_servers_distribution(self):
        exe = str(Path.home() / "CLI Tools" / "Dev's codex")
        with tempfile.TemporaryDirectory() as temp:
            powershell = Path(temp) / "powershell.exe"
            powershell.touch()
            with (mock.patch.object(sys, "platform", "linux"),
                  mock.patch.dict(os.environ, {"WSL_DISTRO_NAME": "Test Ubuntu", "PATH": "/usr/bin",
                                               "CODEX_HOME": "/test/Codex Config"}, clear=True),
                  mock.patch("windows_host.POWERSHELL", str(powershell)),
                  mock.patch("agents.Codex.bin", return_value=exe),
                  mock.patch.object(agent_login.subprocess, "run") as launch):
                launch.return_value.returncode = 0
                self.assertTrue(agent_login.can_launch("codex", exe))
                self.assertEqual(agent_login.open_login("codex"), {"ok": True})
                args = launch.call_args.args[0]
                self.assertEqual(args[:-1], [str(powershell), "-NoProfile", "-NonInteractive", "-EncodedCommand"])
                script = base64.b64decode(args[-1]).decode("utf-16-le")
                self.assertIn('Start-Process -FilePath "$env:SystemRoot\\System32\\wsl.exe"', script)
                self.assertIn('--distribution "Test Ubuntu" --user ', script)
                self.assertIn('--exec /usr/bin/env PATH=/usr/bin "CODEX_HOME=/test/Codex Config"', script)
                quoted_exe = exe.replace("'", "''")
                self.assertIn(f'"{quoted_exe}" login', script)
                launch.return_value.returncode = 1
                with self.assertRaises(OSError):
                    agent_login.open_login("codex")
                powershell.unlink()
                self.assertFalse(agent_login.can_launch("codex", exe))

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
