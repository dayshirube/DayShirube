"""Windows の起動ショートカットがサーバーの識別子を確かめる。"""
import json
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


if __name__ == "__main__":
    unittest.main()
