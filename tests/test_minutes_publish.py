"""Meeting minutes published through the secretary's normal command tool."""
import shlex
import sys
import tempfile
import unittest
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from bridge_ai_agent import Box


class MinutesPublishTest(unittest.TestCase):
    def test_publish_retry_and_same_title(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            memos = root / "data/memos"
            memos.mkdir(parents=True)
            (root / "data/projects").mkdir()
            (root / "data/profile.yaml").write_text("{}\n", encoding="utf-8")
            first, second = "2026-12-11_0900", "2026-12-11_1500"
            raw = "The original memo."
            for mid in (first, second):
                (memos / f"{mid}.md").write_text(
                    "---\nstatus: raw\ncontext: {title: Review, date: '2026-12-11'}\n---\n" + raw + "\n",
                    encoding="utf-8",
                )
            confirmations = []

            def approve(name, details):
                confirmations.append(name)
                return {"behavior": "allow"}

            box = Box(root, approve=approve)
            preview = Path(box.tasks(f"minutes {first}"))
            self.assertFalse(preview.exists())
            self.assertFalse(confirmations)
            denied = Box(root, approve=lambda *_: {"behavior": "deny"})
            with self.assertRaises(PermissionError):
                denied.tasks(f"minutes {first} --text 'Meeting notes'")
            self.assertFalse(preview.exists())
            first_text = "# Review\n\nIt's ready.\n- Ship on Friday."
            self.assertNotIn("（終了コード", box.tasks(shlex.join(["minutes", first, "--text", first_text])))
            self.assertEqual(len(confirmations), 1)
            published = preview.read_text(encoding="utf-8")
            self.assertIn(first_text.split("\n\n")[1], published)
            self.assertIn(raw, published)
            self.assertNotIn("（終了コード", box.tasks(shlex.join(["minutes", first, "--text", first_text])))
            self.assertEqual(list(preview.parent.glob("*.md")), [preview])
            self.assertEqual(preview.read_text(encoding="utf-8"), published)
            draft = root / "afternoon.md"
            draft.write_text("# Afternoon\n\nSecond meeting.", encoding="utf-8")
            self.assertNotIn("（終了コード", box.tasks(shlex.join(["minutes", second, str(draft)])))
            self.assertEqual(preview.read_text(encoding="utf-8"), published)
            other = yaml.safe_load((memos / f"{second}.md").read_text().split("---")[1])["minutes"]
            self.assertNotEqual(Path(other), preview)
            self.assertIn("Second meeting.", Path(other).read_text())
            self.assertEqual(len(list(preview.parent.glob("*.md"))), 2)


if __name__ == "__main__":
    unittest.main()
