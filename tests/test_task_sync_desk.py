"""Settings > Account: what the screen is told about shared projects, and what its buttons do (tools/task_sync_desk.py)."""
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / "tools"), str(Path(__file__).resolve().parent)]
import task_sync
import task_sync_desk as desk
import task_sync_gate as gate
import tasks
from task_sync_file import TaskFile
import test_task_sync_gate as base


class Desk(base.Workspace):
    def setUp(self):
        super().setUp()
        self.grow = self.write(self.a, "grow", base.project("grow", "GROW", "one", "two"))
        self.other = self.b / "data/projects/grow.yaml"

    def act(self, root, action, **more):
        return desk.act(self.shared(root), {"action": action, "project": "grow", **more})

    def change(self, path, task, field, value):
        doc = TaskFile(path.read_text(encoding="utf-8"))
        doc.set(task, field, value)
        path.write_text(doc.text(), encoding="utf-8")

    def differ(self):
        self.act(self.a, "start")
        self.act(self.b, "join")
        self.change(self.grow, "GROW-1", "title", "from A")
        self.act(self.a, "now")
        self.change(self.other, "GROW-1", "title", "from B")
        self.act(self.b, "now")

    def test_looking_sends_no_task(self):
        seen = self.act(self.a, "preview")
        self.assertEqual((seen["tasks"], seen["logs"]), (2, 0))
        self.assertEqual(desk.here(self.shared(self.a)), {"git": False, "at": None, "here": []})
        self.assertEqual((self.asked, self.cloud.writes), ([], 0))

    def test_start_is_shown_at_once_and_offered_to_the_other_pc(self):
        self.act(self.a, "start")
        shown = desk.here(self.shared(self.a))
        self.assertEqual(shown["here"], [{"id": "grow", "ok": True, "why": "", "held": [], "blocked": []}])
        self.assertTrue(shown["at"])
        self.assertEqual(desk.there(self.shared(self.b)), {"there": [{"id": "grow", "name": "grow", "prefix": "GROW"}], "newer": 0, "cloud": "ok",
                                                         "settings": {"can": True, "on": False, "values": None}})
        self.assertEqual(desk.there(self.shared(self.a))["there"], [])
        self.act(self.b, "join")
        self.assertTrue(self.other.exists())
        self.assertEqual(desk.there(self.shared(self.b))["there"], [])

    def test_a_difference_waits_until_one_side_is_kept(self):
        self.differ()
        row, = desk.here(self.shared(self.b))["here"][0]["held"]
        self.assertEqual((row["task"], row["field"], row["mine"], row["theirs"]), ("GROW-1", "title", "from B", "from A"))
        self.assertEqual(desk.waiting(self.shared(self.b)), 1)
        self.assertEqual(self.act(self.b, "choose", task="GROW-1", field="title", side="theirs", code=row["code"]), {"again": False})
        self.assertEqual(desk.waiting(self.shared(self.b)), 0)
        self.assertIn("from A", self.other.read_text(encoding="utf-8"))

    def test_a_choice_made_on_old_words_is_not_used(self):
        self.differ()
        row, = desk.here(self.shared(self.b))["here"][0]["held"]
        self.change(self.other, "GROW-1", "title", "typed after the screen was drawn")
        self.assertEqual(self.act(self.b, "choose", task="GROW-1", field="title", side="theirs", code=row["code"]), {"again": True})
        self.assertIn("typed after the screen was drawn", self.other.read_text(encoding="utf-8"))
        self.assertEqual(desk.here(self.shared(self.b))["here"][0]["held"][0]["mine"], "typed after the screen was drawn")

    def test_leave_and_end(self):
        self.act(self.a, "start")
        self.act(self.b, "join")
        self.act(self.b, "leave")
        self.assertEqual(desk.here(self.shared(self.b))["here"], [])
        self.assertTrue(self.other.exists())
        self.act(self.a, "end")
        self.assertEqual(desk.there(self.shared(self.b))["there"], [])
        self.assertTrue(self.grow.exists())

    def test_ended_on_another_pc_is_said(self):
        self.act(self.a, "start")
        self.act(self.b, "join")
        self.act(self.a, "end")
        self.act(self.b, "now")
        self.assertEqual(desk.here(self.shared(self.b))["here"][0]["why"], "closed")

    def test_what_the_gateway_offers(self):
        def failing(error):
            def ask(_):
                raise error
            return gate.Shared(self.a, gate.Gate(ask))
        for error, cloud in ((gate.Stopped("no_plan"), "no_plan"), (gate.Stopped("signed_out"), "signed_out"), (gate.Stopped("off"), "off"),
                             (gate.Offline("down"), "offline"), (task_sync.Refused("bad_request"), "off")):
            with self.subTest(cloud):
                self.assertEqual(desk.there(failing(error)), {"there": [], "newer": 0, "cloud": cloud,
                                                              "settings": {"can": False, "on": False, "values": None}})

    def test_a_workspace_that_syncs_through_git(self):
        subprocess.run(["git", "init", "-q", str(self.a)], check=True)
        subprocess.run(["git", "-C", str(self.a), "remote", "add", "origin", "https://example.com/x.git"], check=True)
        self.assertTrue(desk.here(self.shared(self.a))["git"])
        with self.assertRaisesRegex(task_sync.Paused, "^git_sync$"):
            self.act(self.a, "start")
        self.assertEqual(self.cloud.writes, 0)

    def test_unknown_buttons(self):
        for request in ({"action": "names"}, {}, {"action": "choose", "side": "both"}):
            with self.subTest(request), self.assertRaises(ValueError):
                desk.act(self.shared(self.a), request)

    def test_words_of_a_value(self):
        for value, words in ((None, ""), ("a", "a"), (2, "2"), ([], ""), (["a", "b"], "a\nb"), ([{"title": "spec", "url": "https://example.com"}], "spec · https://example.com")):
            with self.subTest(value):
                self.assertEqual(desk.text(value), words)


class Window(base.Workspace):
    """What tasks.py answers to the screen."""

    def setUp(self):
        super().setUp()
        self.write(self.a, "grow", base.project("grow", "GROW", "one", "two"))

    def test_not_linked(self):
        with patch.object(tasks, "_task_sync", return_value=None), patch.object(tasks, "refresh_outputs"):
            self.assertEqual(tasks.task_sync_status(False), {"linked": False})
            self.assertEqual(tasks.task_sync_act({"action": "now"})["code"], "signed_out")

    def test_a_press_answers_with_the_new_state(self):
        with patch.object(tasks, "_task_sync", side_effect=lambda: self.shared(self.a)), patch.object(tasks, "refresh_outputs") as drawn, \
                patch.object(tasks, "app_payload", return_value={"projects": []}):
            self.assertEqual(tasks.task_sync_act({"action": "preview", "project": "grow"})["tasks"], 2)
            drawn.assert_not_called()
            done = tasks.task_sync_act({"action": "start", "project": "grow"})
            self.assertEqual((done["linked"], done["here"][0]["ok"], done["data"]), (True, True, {"projects": []}))
            again = tasks.task_sync_act({"action": "start", "project": "grow"})
            self.assertTrue(again["error"] and again["code"])

    def test_looking_at_skills_changes_nothing_and_a_press_draws_the_screen_again(self):
        shared = self.shared(self.a)
        self.cloud.kinds = {**self.cloud.kinds, "portable": 1}
        skill = shared.workspace / "skills/demo/SKILL.md"
        skill.parent.mkdir(parents=True)
        skill.write_text("hello")
        with patch.object(tasks, "_task_sync", return_value=shared), patch.object(tasks, "refresh_outputs") as drawn, \
                patch.object(tasks, "app_payload", return_value={"projects": []}):
            row, = tasks.task_sync_act({"action": "portable-review"})["items"]
            drawn.assert_not_called()
            done = tasks.task_sync_act({"action": "portable-apply", "items": [{"key": row["key"], "do": "send", "code": row["code"]}]})
            drawn.assert_called_once()
            self.assertEqual((done["results"], done["data"]), ([{"key": "skills/demo", "ok": True, "why": ""}], {"projects": []}))
            self.assertEqual(tasks.task_sync_act({"action": "portable-apply", "items": []})["code"], "busy")


if __name__ == "__main__":
    unittest.main()
