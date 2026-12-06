"""パック初回案内の保存先・新規会話・旧版の案内の取り扱い。"""
from concurrent.futures import ThreadPoolExecutor
import json
import sys
import time
import unittest
import uuid
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import packs
import settings
import tasks


class PackWelcome(unittest.TestCase):
    def setUp(self):
        self.ws = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.sessions = self.ws / "data" / "chat_sessions.json"
        self.sessions.parent.mkdir()
        self.enterContext(patch.object(tasks, "ROOT", self.ws))
        self.enterContext(patch.object(tasks, "DATA", self.sessions.parent))
        self.enterContext(patch.object(tasks, "CHAT_SESSIONS", self.sessions))
        self.enterContext(patch.object(tasks, "CHAT_JOBS", {}))
        self.enterContext(patch.object(packs, "_redeploy"))

    def pack(self, pid="calendar"):
        return next(p for p in tasks._packs() if p["id"] == pid)

    def test_pending_survives_reload_and_only_user_confirms_setup(self):
        packs._save_state(self.ws, {"installed_official": []})
        packs.set_enabled(self.ws, "calendar", True)
        packs.set_enabled(self.ws, "pm", True)
        self.assertEqual(self.pack().get("welcome", {}).get("state"), "pending")
        generation = self.pack()["welcome"]["installation"]
        packs.confirm_welcome(self.ws, "calendar", generation)
        self.assertEqual(self.pack()["welcome"]["state"], "ready")
        self.assertEqual(self.pack("pm")["welcome"]["state"], "pending")
        packs.set_enabled(self.ws, "calendar", False)   # 止めても案内の状態は残る
        packs.set_enabled(self.ws, "calendar", True)
        self.assertEqual(self.pack()["welcome"]["state"], "ready")
        packs.uninstall(self.ws, "calendar")   # アンインストールで初めからに戻る
        self.assertNotIn("welcome", self.pack())
        packs.set_enabled(self.ws, "calendar", True)
        with self.assertRaises(ValueError):
            packs.confirm_welcome(self.ws, "calendar", generation)
        self.assertEqual(self.pack()["welcome"]["state"], "pending")

    def test_only_dedicated_legacy_workspace_chat_can_be_reopened(self):
        sid = str(uuid.uuid4())
        title = "パックの使い始め: " + self.pack()["name"]
        row = {"id": sid, "title": title, "cwd": str(self.ws.parent)}
        self.sessions.write_text(json.dumps([row]))
        self.assertEqual(self.pack().get("welcome", {}).get("state"), "unknown")
        row.update(cwd=str(self.ws), custom_title="表示名を変えた")
        self.sessions.write_text(json.dumps([row]))
        self.assertEqual(self.pack()["welcome"]["session"], sid)
        self.assertEqual(self.pack()["welcome"]["state"], "started")

    def test_two_pack_confirmations_keep_both_records(self):
        packs._save_state(self.ws, {"installed_official": []})
        ids = ["calendar", "pm"]
        for pid in ids:
            packs.set_enabled(self.ws, pid, True)
        generations = [self.pack(pid)["welcome"]["installation"] for pid in ids]
        save = packs._save_state

        def slow_disk(ws, data):
            time.sleep(0.05)
            save(ws, data)

        with patch.object(packs, "_save_state", side_effect=slow_disk), ThreadPoolExecutor(max_workers=2) as pool:
            list(pool.map(lambda pid, gen: packs.confirm_welcome(self.ws, pid, gen), ids, generations))
        self.assertEqual([self.pack(pid)["welcome"]["state"] for pid in ids], ["ready", "ready"])

    def test_new_workspace_job_is_idempotent_and_keeps_its_pack_identity(self):
        packs._save_state(self.ws, {"installed_official": []})
        packs.set_enabled(self.ws, "calendar", True)
        marker = {"id": "calendar", "installation": self.pack()["welcome"]["installation"]}
        request = {"message": "使い始め", "welcome": marker, "session": str(uuid.uuid4()), "project": "app",
                   "active_session": str(uuid.uuid4()), "title": "案内", "agent": "codex"}

        def start(message, session, model, mode, project=None, **kwargs):
            self.assertIsNone(session)
            self.assertIsNone(project)
            self.assertFalse(kwargs.get("handoff_from") or kwargs.get("active_session"))
            tasks.CHAT_JOBS["job"] = {"done": False, "session": None, "native": None, "title": "案内",
                                      "cwd": str(self.ws), "agent": "codex"}
            return "job"

        with patch.object(tasks, "chat_start", side_effect=start) as launch:
            self.assertEqual(tasks.chat_start_request(request), "job")
            self.assertEqual(tasks.chat_start_request(request), "job")
            launch.assert_called_once()
        sid = str(uuid.uuid4())
        tasks._chat_bind_session(tasks.CHAT_JOBS["job"], sid, None)
        self.assertEqual(self.pack()["welcome"]["session"], sid)
        self.assertEqual(self.pack()["welcome"]["state"], "started")

    def test_busy_agent_leaves_installation_pending(self):
        packs._save_state(self.ws, {"installed_official": []})
        packs.set_enabled(self.ws, "calendar", True)
        marker = {"id": "calendar", "installation": self.pack()["welcome"]["installation"]}
        tasks.CHAT_JOBS.update({str(i): {"done": False, "agent": "codex", "session": None}
                                for i in range(settings.CHAT_RUNNING_DEFAULT)})
        with self.assertRaisesRegex(ValueError, f"同時に{settings.CHAT_RUNNING_DEFAULT}件"):
            tasks.chat_start_request({"message": "案内", "agent": "codex", "welcome": marker})
        self.assertEqual(self.pack()["welcome"]["state"], "pending")
