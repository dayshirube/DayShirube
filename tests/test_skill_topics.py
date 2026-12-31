"""Exercise the issue lifecycle without network access."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import skill_grow as grow
import skill_topics as topics
import skill_trials
import skill_optimize

OLD = "---\nname: demo\ndescription: Reports\n---\n# Report\nRead notes.\nInclude totals.\n"
AUTO = {"preferences": {"skill_grow": True, "skill_grow_auto_adopt": True}}
EDIT = dict(notes=[1, 2], summary="Read the archive", kind="edit", before="Read notes.", after="Read notes and archives.")
OTHER = dict(notes=[3], kind="review", summary="Units", before="Include totals.", after="Include totals and units.")


def trial(payload, prompt):
    if "tasks" not in payload:
        return json.dumps({"cases": [{"task": "Start", "must": "notes", "avoid": "skip"},
                                     {"task": "Finish", "must": "totals", "avoid": "omit"},
                                     {"task": "Adjust", "must": "archives", "avoid": "guess"}]})
    return json.dumps({"answers": ["notes", "totals", "archives" if "archives" in payload["skill"] else "guess"]})


class TopicTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name).resolve()
        self.args = self.ws, [], "demo", "workspace"
        self.doc = self.ws / "skills/demo/SKILL.md"
        self.doc.parent.mkdir(parents=True)
        self.doc.write_text(OLD)
        for text in ("read archived notes", "consult archives", "check units"):
            grow.add_note(*self.args, text)

    def draft(self, *items):
        return grow.make(*self.args, ask=lambda _: json.dumps(dict(topics=items)))["topics"]

    def test_partition_and_held(self):
        with self.assertRaises(ValueError):
            self.draft(EDIT, EDIT)
        with self.assertRaises(ValueError):
            self.draft(dict(EDIT, notes=[0]))
        edits = self.draft(EDIT)
        self.assertEqual([e["kind"] for e in edits], ["edit", "decision"])
        topics.toggle(*self.args, edits[0]["id"], "hold")
        self.assertTrue(self.draft(EDIT, OTHER)[0]["held"])
        with patch.object(grow, "_ask_ai") as ask:
            grow.auto(self.ws, [], AUTO)
            ask.assert_not_called()
        p = grow.overview(self.ws, [])[0]["topics"][0]
        topics.toggle(*self.args, p["id"], "resume")
        self.assertFalse(grow.overview(self.ws, [])[0]["topics"][0]["held"])

    def test_independent_adoption(self):
        a, b = self.draft(EDIT, OTHER)
        with self.assertRaises(ValueError):
            grow.decide(*self.args, a["id"], adopt=True)
        result = topics.verify(*self.args, a["id"], ask=trial)
        self.assertTrue(result["trial"]["passed"])
        with self.assertRaises(ValueError):
            grow.decide(*self.args, a["id"], adopt=True)
        grow.add_note(*self.args, "later")
        grow.decide(*self.args, result["id"], adopt=True)
        row = grow.overview(self.ws, [])[0]
        self.assertIn("archives", self.doc.read_text())
        self.assertNotIn("units", self.doc.read_text())
        self.assertEqual(len(row["notes"]), 2)
        self.assertTrue(row["proposal"]["outdated"])
        remaining = row["topics"][0]
        self.assertNotEqual(remaining["id"], b["id"])
        self.assertIn("units", remaining["diff"])
        grow.decide(*self.args, remaining["id"], adopt=False)
        self.assertEqual([n["text"] for n in grow.overview(self.ws, [])[0]["notes"]], ["later"])

    def test_conflict_and_stale(self):
        a, b = self.draft(EDIT, dict(OTHER, before="Read notes."))
        result = topics.verify(*self.args, a["id"], ask=trial)
        grow.decide(*self.args, result["id"], adopt=True)
        self.assertEqual(grow.overview(self.ws, [])[0]["topics"][0]["kind"], "decision")
        self.doc.write_text(OLD)
        self.assertTrue(grow.overview(self.ws, [])[0]["proposal"]["stale"])

    def test_verified_auto_and_recovery(self):
        self.draft(EDIT, OTHER)
        with patch.object(grow, "_ask_ai", side_effect=trial) as ask:
            grow.auto(self.ws, [], AUTO)
            self.assertEqual(ask.call_count, 4)
        self.assertTrue(skill_optimize.config(self.ws)["_daily"]["day"])
        self.assertIn("archives", self.doc.read_text())
        self.assertEqual(len(grow.overview(self.ws, [])[0]["notes"]), 1)
        grow.revert(self.ws, [], grow.auto_history(self.ws)[0]["id"])
        self.assertEqual(self.doc.read_text(), OLD)

    def test_failed_trial_and_changed_base(self):
        a, b = self.draft(EDIT, OTHER)
        result = topics.verify(*self.args, a["id"], ask=lambda *_: "{}")
        self.assertTrue(result["trial"]["failed"])
        with self.assertRaises(ValueError):
            grow.decide(*self.args, result["id"], adopt=True)
        def change(payload, prompt):
            self.doc.write_text(OLD + "external\n")
            return trial(payload, prompt)
        with self.assertRaises(ValueError):
            topics.verify(*self.args, result["id"], ask=change)
        self.assertIn("external", self.doc.read_text())

    def test_covered_and_untrusted(self):
        grow.add_note(*self.args, "Include totals.")
        topics.close_exact(self.ws, [])
        self.assertEqual(len(grow._open(self.ws, "demo", "workspace")), 3)
        a, b = self.draft(dict(EDIT, kind="covered", before="Read notes."), dict(OTHER, kind="covered", before="absent"))
        self.assertEqual(b["kind"], "decision")
        topics.toggle(*self.args, a["id"], "covered")
        self.assertEqual(len(grow.overview(self.ws, [])[0]["notes"]), 1)
        self.assertEqual(self.doc.read_text(), OLD)

    def test_important_even_if_passed(self):
        a, _ = self.draft(dict(EDIT, after="Publish notes and archives."), OTHER)
        self.assertEqual(a["kind"], "review")
        result = topics.verify(*self.args, a["id"], ask=trial)
        self.assertTrue(result["trial"]["passed"])
        self.assertFalse(grow._try_auto_adopt(self.ws, [], result))
        self.assertEqual(self.doc.read_text(), OLD)

    def test_inconclusive_comparison(self):
        def unchanged(payload, prompt):
            return trial(dict(payload, skill="archives"), prompt)
        scores = skill_trials.compare(OLD, OLD+"archives", ask=unchanged, feedback=["archive"])
        self.assertFalse(scores["passed"])


if __name__ == "__main__":
    unittest.main()
