import datetime as dt
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

TOOLS = Path(__file__).resolve().parents[1] / "tools"


class StartupTaskBrief(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        self.workspace = root / "workspace"
        self.project = root / "project"
        self.project.mkdir()
        data = self.workspace / "data"
        (data / "projects").mkdir(parents=True)
        (data / "daily").mkdir()
        (data / "profile.yaml").write_text("{}")
        (data / "folders.yaml").write_text(json.dumps({"folders": [
            {"role": "作業", "project": "test", "path": str(self.project)},
        ]}))
        today = dt.date.today()
        due = (today - dt.timedelta(days=7)).isoformat()
        tasks = [{"id": f"TEST-{i}", "status": "todo", "title": f"Example task {i}",
                  "due": due, "next_action": f"Details for task {i}"} for i in range(1, 6)]
        tasks.extend([
            {"id": "TEST-6", "status": "doing", "title": "In progress", "resume_note": "Read previous results"},
            {"id": "TEST-7", "status": "todo", "title": "Scheduled task"},
            {"id": "TEST-8", "status": "done", "title": "Finished task"},
        ])
        (data / "projects/test.yaml").write_text(json.dumps({"id": "test", "name": "Test project", "tasks": tasks}))
        (data / "daily" / f"{today.isoformat()}.md").write_text(
            "## 時間割\n| 時間 | 内容 | タスク | 一手 |\n| 09:00-10:00 | Scheduled task | TEST-7 | Planned action |\n"
        )

    def run_script(self, script, *args):
        env = {**os.environ, "BRIDGE_HOME": str(self.workspace), "DAYSHIRUBE_CHAT_JOB": "test"}
        return subprocess.run([sys.executable, str(TOOLS / script), *args], cwd=self.workspace,
                              env=env, capture_output=True, text=True, check=True, timeout=30).stdout

    def test_folder_brief_prioritizes_todays_tasks_and_keeps_full_command(self):
        short = self.run_script("tasks.py", "folder-tasks", str(self.project), "--brief")
        full = self.run_script("tasks.py", "folder-tasks", str(self.project))
        ids = [line.split()[1] for line in short.splitlines() if line.startswith("- TEST-")]
        self.assertEqual(ids, ["TEST-7", "TEST-6", "TEST-1", "TEST-2", "TEST-3"])
        self.assertIn("09:00-10:00 TEST-7 Scheduled task / Planned action", short)
        self.assertIn("ほか 2 件", short)
        self.assertNotIn("Read previous results", short)
        self.assertIn("再開メモ: Read previous results", full)
        self.assertIn("TEST-5", full)

    def test_workspace_brief_limits_overdue_tasks_without_changing_summary(self):
        output = self.run_script("hooks/session_brief.py")
        brief = json.loads(output)["hookSpecificOutput"]["additionalContext"]
        full = self.run_script("tasks.py", "summary")
        self.assertIn("期限超過（約束の期限）（5件）", brief)
        self.assertIn("ほか 2 件", brief)
        self.assertIn("Example task 3", brief)
        self.assertNotIn("Example task 4", brief)
        self.assertNotIn("Details for task 1", brief)
        self.assertIn("Details for task 1", full)
        self.assertIn("Example task 5", full)
