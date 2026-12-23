import sys
import tempfile
import unittest
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import project_settings  # noqa: E402


class ProjectSettingsTest(unittest.TestCase):
    def test_updates_metadata_without_rewriting_tasks_or_comments(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            path = folder / "legacy.yaml"
            task_text = 'tasks:\n  - id: OLD-1  # Keep this task\n    title: "Keep this spelling"\n'
            path.write_text('id: old\nprefix: OLD\nname: "Project #1" # Keep this comment\nshort: Custom\n' + task_text, encoding="utf-8")
            projects = [{**yaml.safe_load(path.read_text(encoding="utf-8")), "_file": path.name}]
            project_settings.update(folder, projects, {"id": "old", "name": "Project #2", "color": 7})
            text = path.read_text(encoding="utf-8")
            self.assertIn('name: "Project #2" # Keep this comment', text)
            self.assertIn(task_text, text)
            self.assertEqual(yaml.safe_load(text)["short"], "Custom")
            self.assertEqual(yaml.safe_load(text)["color"], 7)
            with self.assertRaises(ValueError):
                project_settings.update(folder, projects, {"id": "old", "name": "Different", "color": 12})
            self.assertEqual(path.read_text(encoding="utf-8"), text)

    def test_handles_empty_and_block_values(self):
        text = "name: >-\n  The previous name\ncolor:\ntasks: []\n"
        updated = project_settings._edit_yaml(text, {"name": "Current name", "color": 2})
        self.assertEqual(yaml.safe_load(updated), {"name": "Current name", "color": 2, "tasks": []})
