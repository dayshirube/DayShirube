"""Check durable task references using fresh Python processes and a temporary workspace."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class DocumentHistory(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        (self.root / "data").mkdir()
        (self.root / "data/profile.yaml").write_text("{}")
        (self.root / "data/folders.yaml").write_text("folders: []")
        self.file = self.root / "data/pack-store/documents/group-task/history.json"

    def send(self, action, changes=(), fail=False):
        script = ("import tasks,json,sys; handler=tasks.pack_hook('post','/api/task-documents');"
                  "print(json.dumps(handler(json.load(sys.stdin))))")
        result = subprocess.run([sys.executable, "-c", script], cwd=Path(__file__).resolve().parents[1] / "tools",
                                env={**os.environ, "BRIDGE_HOME": str(self.root)}, text=True,
                                input=json.dumps(dict(action=action, changes=changes)), capture_output=True)
        if fail:
            self.assertNotEqual(result.returncode, 0)
            return
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)["history"].get("DEMO-1", {})

    def change(self, name, **patch):
        return dict(task="DEMO-1", path=str(self.root / name), patch=patch)

    def test_restart_merge_and_retention(self):
        self.assertEqual(self.send("list"), {})
        self.assertFalse(self.file.exists())
        self.send("update", [self.change("a.md", state="hide", read=150), self.change("b.md", state="pin")])
        self.send("import", [self.change("a.md", state="pin", read=120, made=100)])
        self.send("update", [self.change(f"{i}.md", read=i+1) for i in range(104)])
        rows = self.send("list")
        self.assertEqual(len(rows), 102)
        self.assertEqual(rows[str(self.root / "a.md")], dict(state="hide", read=150, made=100))
        self.assertNotIn(str(self.root / "3.md"), rows)
        self.assertIn(str(self.root / "4.md"), rows)

    def test_invalid_batch_does_not_replace_history(self):
        self.send("update", [self.change("a.md", read=10)])
        saved = self.file.read_bytes()
        self.send("update", [self.change("a.md", state="pin"), self.change("../bad.md", state="pin")], fail=True)
        self.assertEqual(self.file.read_bytes(), saved)
        self.file.write_text("{")
        self.send("update", [self.change("b.md", made=1)], fail=True)
        self.assertEqual(self.file.read_text(), "{")
