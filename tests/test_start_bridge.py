"""Windows の起動ショートカットがサーバーの識別子を確かめる。"""
import json
import plistlib
import subprocess
import sys
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import start_bridge
import first_run
import autostart_mac


class StartBridgeTest(unittest.TestCase):
    workspace = Path("/workspace")
    system = Path("/mnt/c/Windows/System32")
    port = 8765

    def health(self, **fields):
        return subprocess.CompletedProcess([], 0, stdout=json.dumps({
            "workspace": start_bridge.fingerprint(self.workspace),
            "core": start_bridge.fingerprint(CORE),
            "reload": {"pending": False},
            "app_update": None,
            "chats": 0,
            **fields,
        }).encode())

    def test_opens_browser_with_additional_health_fields(self):
        with patch.object(start_bridge.subprocess, "run", side_effect=[self.health(), None]) as run, \
             patch.object(start_bridge, "browser_command", return_value=["open-browser"]):
            start_bridge.open_in_browser(self.workspace, self.system, self.port)
        self.assertEqual(run.call_count, 2)
        run.assert_called_with(["open-browser"], check=True, timeout=10)

    def test_rejects_different_workspace_or_core(self):
        for field in ("workspace", "core"):
            with self.subTest(field=field), \
                 patch.object(start_bridge.subprocess, "run", return_value=self.health(**{field: "other"})) as run:
                with self.assertRaisesRegex(RuntimeError, "別の本体またはワークスペース"):
                    start_bridge.open_in_browser(self.workspace, self.system, self.port)
                run.assert_called_once()


class FirstRunTest(unittest.TestCase):
    def test_recognizes_windows_workspace_from_json(self):
        workspace = r"C:\ユーザー\My Work\DayShirube"
        data = ("window.TASK_DATA = " + json.dumps({"root": workspace}) + ";").encode()
        with patch.object(first_run.urllib.request, "urlopen", return_value=BytesIO(data)):
            self.assertEqual(first_run.serving_root(8765), workspace)

    def test_mac_detached_start_uses_login_session_job(self):
        with (
            patch.object(first_run.sys, "platform", "darwin"),
            patch.object(first_run, "ensure_yaml"),
            patch.object(first_run, "is_workspace", return_value=True),
            patch.object(first_run, "serving_root") as root,
            patch.object(autostart_mac, "start_session") as start,
            patch.object(first_run.subprocess, "Popen") as popen,
            patch.object(first_run, "say"),
            patch.object(Path, "mkdir"),
        ):
            workspace = Path("/workspace")
            root.side_effect = [None, str(workspace)]
            self.assertEqual(first_run._main(["--workspace", str(workspace), "--detach", "--no-open"]), 0)
            self.assertEqual(start.call_args.args[:2], (workspace, 8765))
            popen.assert_not_called()

    def test_wait_for_predecessor_waits_for_process_to_exit(self):
        with patch.object(first_run.os, "kill", side_effect=[None, ProcessLookupError]) as kill, \
             patch.object(first_run.socket, "create_connection"), \
             patch.object(first_run.time, "sleep") as sleep:
            first_run.wait_for_predecessor(123, 8765)
        self.assertEqual(kill.call_count, 2)
        sleep.assert_called_once()

    def test_reused_predecessor_pid_does_not_block_an_empty_port(self):
        with patch.object(first_run.os, "kill"), \
             patch.object(first_run.socket, "create_connection", side_effect=ConnectionRefusedError), \
             patch.object(first_run.time, "sleep") as sleep:
            first_run.wait_for_predecessor(123, 8765)
        sleep.assert_not_called()


class MacLaunchAgentTest(unittest.TestCase):
    def test_temporary_agent_waits_for_previous_server(self):
        configs = []

        def launchctl(command, target, path=None):
            if command == "bootstrap":
                configs.append((target, Path(path), plistlib.loads(Path(path).read_bytes())))
                return subprocess.CompletedProcess([], 0)
            return subprocess.CompletedProcess([], 1)

        with patch.object(autostart_mac, "_launchctl", side_effect=launchctl), \
             patch.object(autostart_mac, "_domain", return_value="gui/501"):
            autostart_mac.start_session(Path("/workspace"), 8765, {"PATH": "/bin"}, previous_pid=123)
        [(domain, plist, config)] = configs
        self.assertEqual(domain, "gui/501")
        self.assertEqual(config["LimitLoadToSessionType"], "Aqua")
        self.assertEqual(config["ProgramArguments"][-2:], ["--wait-for-pid", "123"])
        self.assertEqual(config["KeepAlive"], {"SuccessfulExit": False})
        self.assertFalse(plist.exists())
        service = config["Label"]
        env = config["EnvironmentVariables"]
        self.assertTrue(autostart_mac.managed(8765, {**env, "XPC_SERVICE_NAME": service}))
        self.assertFalse(autostart_mac.managed(8765, env))
        self.assertTrue(autostart_mac.managed(8765, {"XPC_SERVICE_NAME": autostart_mac.label()}))


if __name__ == "__main__":
    unittest.main()
