"""The way to the gateway, the rounds in the background, and `tasks.py task-sync` (tools/task_sync_gate.py)."""
from contextlib import redirect_stderr, redirect_stdout
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import urllib.error

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / "tools"), str(Path(__file__).resolve().parent)]
import cloud_link
import task_sync
import task_sync_gate as gate
import tasks
from task_sync_file import TaskFile
from task_sync_stand_in import StandIn


def project(name, prefix, *titles):
    rows = "".join(f"  - id: {prefix}-{i}\n    title: {t}\n    status: todo\n" for i, t in enumerate(titles, 1))
    return f"id: {name}\nprefix: {prefix}\nname: {name}\nmembers: []\nreport_to: []\nlinks: []\ntasks:\n{rows}"


class Answers(unittest.TestCase):
    """What the PC makes of each answer from the gateway."""

    def ask(self, failure):
        way = gate.over_https({"url": "https://gateway.example", "token": "key"})
        with patch.object(cloud_link, "_post", side_effect=failure) as post:
            try:
                way.reserve("grow")
            finally:
                self.assertEqual(post.call_args.args[0], "https://gateway.example/sync/tasks")
                self.assertEqual(post.call_args.kwargs["token"], "key")

    def code(self, number, body=b"{}"):
        return urllib.error.HTTPError("https://gateway.example", number, "", {}, io.BytesIO(body))

    def test_the_gateway_knows_the_pc_but_does_not_serve_it(self):
        for number, why in ((401, "signed_out"), (402, "no_plan"), (403, "signed_out"), (404, "off")):
            with self.subTest(number), self.assertRaisesRegex(gate.Stopped, f"^{why}$"):
                self.ask(self.code(number))

    def test_a_request_that_can_never_succeed(self):
        for failure, why in ((self.code(409, b'{"error": "full"}'), "full"), (self.code(413), "too_large")):
            with self.subTest(why), self.assertRaisesRegex(task_sync.Refused, f"^{why}$"):
                self.ask(failure)

    def test_everything_else_is_sent_again_later(self):
        for failure in (self.code(500), self.code(503), self.code(429), self.code(409, b"<html>"), self.code(409, b"[]"),
                        urllib.error.URLError("down"), TimeoutError(), ValueError("not JSON")):
            with self.subTest(failure), self.assertRaises(gate.Offline):
                self.ask(failure)


class Workspace(unittest.TestCase):
    def setUp(self):
        self.cloud = StandIn()
        self.cloud.active.add("me")
        self.a, self.b = self.workspace(), self.workspace()
        self.asked = []

    def workspace(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        (root / "data/projects").mkdir(parents=True)
        (root / "data/profile.yaml").write_text("{}\n", encoding="utf-8")
        return root

    def write(self, root, name, text, file=None):
        path = root / "data/projects" / f"{file or name}.yaml"
        path.write_text(text, encoding="utf-8")
        return path

    def shared(self, root, user="me"):
        def ask(body):
            self.asked.append(body["do"])
            return self.cloud.answer(user, body)
        return gate.Shared(root, gate.Gate(ask))


class Rounds(Workspace):
    def setUp(self):
        super().setUp()
        self.grow = self.write(self.a, "grow", project("grow", "GROW", "one", "two"))
        self.home = self.write(self.a, "home", project("home", "HOME", "three"))
        for name in ("grow", "home"):
            self.shared(self.a).start(name)

    def test_only_what_was_chosen_travels(self):
        self.write(self.a, "diary", project("diary", "DIARY", "private words"))
        self.shared(self.a).round()
        self.assertNotIn("private words", self.cloud.text())
        self.assertEqual(self.shared(self.a).names(), ["grow", "home"])

    def test_two_pcs(self):
        self.assertTrue(self.shared(self.b).join("grow")["held"] == {})
        doc = TaskFile(self.grow.read_text(encoding="utf-8"))
        doc.set("GROW-1", "title", "changed here")
        self.grow.write_text(doc.text(), encoding="utf-8")
        self.assertTrue(self.shared(self.a).round()["grow"]["changed"] is False)
        self.assertTrue(self.shared(self.b).round()["grow"]["changed"])
        self.assertIn("changed here", (self.b / "data/projects/grow.yaml").read_text(encoding="utf-8"))
        self.assertFalse((self.b / "data/projects/home.yaml").exists())

    def test_a_quiet_round_is_one_question_for_all_projects(self):
        self.shared(self.a).round()
        self.asked.clear()
        writes = self.cloud.writes
        self.shared(self.a).round()
        self.assertEqual((self.asked, self.cloud.writes), (["units"], writes))

    def test_the_question_is_asked_again_every_round(self):
        again = self.shared(self.a)
        again.round()
        self.asked.clear()
        again.round()
        self.assertEqual(self.asked, ["units"])

    def test_one_broken_file_does_not_stop_the_other_project(self):
        self.grow.write_text("tasks: [", encoding="utf-8")
        doc = TaskFile(self.home.read_text(encoding="utf-8"))
        doc.set("HOME-1", "title", "still sent")
        self.home.write_text(doc.text(), encoding="utf-8")
        done = self.shared(self.a).round()
        self.assertFalse(done["grow"]["ok"])
        self.assertTrue(done["home"]["ok"])
        self.assertIn("still sent", self.cloud.text())
        self.assertEqual(self.grow.read_text(encoding="utf-8"), "tasks: [")

    def test_no_plan_and_no_network_are_said_and_change_nothing(self):
        before = self.grow.read_text(encoding="utf-8")
        self.cloud.active.clear()
        done = self.shared(self.a).round()
        self.assertEqual({p: r["why"] for p, r in done.items()}, {"grow": "no_plan", "home": "no_plan"})
        self.assertEqual(self.shared(self.a).status()["projects"]["home"]["why"], "no_plan")

        def down(_):
            raise gate.Offline
        done = gate.Shared(self.a, gate.Gate(down)).round()
        self.assertEqual({r["why"] for r in done.values()}, {"offline"})
        self.assertEqual(self.grow.read_text(encoding="utf-8"), before)

    def test_leaving_keeps_the_file_and_the_other_pc(self):
        self.shared(self.b).join("grow")
        before = self.grow.read_text(encoding="utf-8")
        self.shared(self.a).leave("grow")
        self.assertEqual(self.shared(self.a).names(), ["home"])
        self.assertEqual(self.grow.read_text(encoding="utf-8"), before)
        self.assertTrue(self.shared(self.b).round()["grow"]["ok"])
        self.assertIsNone(self.shared(self.a).next_id("grow"))

    def test_ending_forgets_everything_and_the_other_pc_is_told(self):
        self.shared(self.b).join("grow")
        self.shared(self.a).end("grow")
        self.assertNotIn("two", self.cloud.text())
        copy = self.b / "data/projects/grow.yaml"
        before = copy.read_text(encoding="utf-8")
        self.assertEqual(self.shared(self.b).round()["grow"]["why"], "closed")
        self.assertEqual(copy.read_text(encoding="utf-8"), before)

    def test_another_account_sees_nothing(self):
        self.cloud.active.add("you")
        other = self.shared(self.b, "you")
        self.assertEqual(other.gate.projects(), {})
        with self.assertRaisesRegex(task_sync.Paused, "not_shared"):
            other.join("grow")

    def test_what_a_newer_version_shared_is_said_and_left_alone(self):
        ask = self.shared(self.a).gate.ask
        ask({"do": "open", "kind": "skill", "format": 1, "id": "grow", "prefix": "S", "name": "a skill", "number": 1})
        ask({"do": "open", "kind": "tasks", "format": 2, "id": "later", "prefix": "LATER", "name": "Later", "number": 1})
        other = self.shared(self.b)
        self.assertEqual(sorted(other.gate.projects()), ["grow", "home"])
        self.assertEqual([v["name"] for v in other.gate.beyond()], ["a skill", "Later"])
        with self.assertRaisesRegex(task_sync.Paused, "too_new"):
            other.join("later")
        self.assertTrue(other.join("grow")["held"] == {})
        self.assertFalse((self.b / "data/projects/later.yaml").exists())

    def test_ending_works_without_a_plan_or_a_list(self):
        shared = self.shared(self.a)
        self.asked.clear()
        shared.end("grow")
        self.assertEqual(self.asked, ["close"])
        self.assertEqual(shared.names(), ["home"])

    def test_a_file_with_another_name(self):
        self.write(self.a, "work", project("work", "WORK", "four"), file="my work")
        self.shared(self.a).start("work")
        self.assertIn("sync_id", (self.a / "data/projects/my work.yaml").read_text(encoding="utf-8"))
        self.assertFalse((self.a / "data/projects/work.yaml").exists())

    def test_a_name_that_leaves_the_folder(self):
        for name in ("../../x", "a/b", ""):
            with self.subTest(name), self.assertRaises(task_sync.Paused):
                self.shared(self.a).start(name)

    def test_text_that_looks_like_a_password_stays_here(self):
        token = "ghp_" + "a1B2c3D4e5F6" * 3
        doc = TaskFile(self.grow.read_text(encoding="utf-8"))
        doc.set("GROW-1", "next_action", f"token {token}")
        self.grow.write_text(doc.text(), encoding="utf-8")
        self.assertEqual(self.shared(self.a).round()["grow"]["blocked"], {"GROW-1": "secret"})
        self.assertNotIn(token, self.cloud.text())
        self.assertIn(token, self.grow.read_text(encoding="utf-8"))


class Waiting(Workspace):
    def test_how_long_between_two_questions(self):
        path = self.write(self.a, "grow", project("grow", "GROW", "one"))
        shared = self.shared(self.a)
        shared.start("grow")

        def waited(in_use, save_at=None):
            now = [0]

            def sleep(seconds):
                now[0] += seconds
                if now[0] == save_at:
                    path.write_text(path.read_text(encoding="utf-8") + "# saved\n", encoding="utf-8")
            gate.wait(shared, shared.stamps(), lambda: in_use, sleep=sleep, clock=lambda: now[0])
            return now[0]
        self.asked.clear()
        self.assertEqual((waited(True), waited(False), waited(False, 20)), (60, 600, 20))
        self.assertEqual(self.asked, [])


class Commands(Workspace):
    def setUp(self):
        super().setUp()
        self.root = self.a
        for name, value in (("ROOT", self.a), ("DATA", self.a / "data"), ("GEN", self.a / ".bridge"), ("PROJECTS", self.a / "data/projects")):
            self.enterContext(patch.object(tasks, name, value))
        self.enterContext(patch.object(tasks, "refresh_outputs"))
        self.enterContext(patch.object(cloud_link, "load", return_value={"url": "https://gateway.example", "token": "key"}))
        self.enterContext(patch.object(gate, "over_https", lambda conf: self.shared(self.a).gate))
        self.path = self.write(self.a, "grow", project("grow", "GROW", "one", "two"))

    def run_cli(self, *args):
        out = io.StringIO()
        with redirect_stdout(out), redirect_stderr(out):
            code = tasks.main(["tasks.py", "task-sync", *args])
        return code, out.getvalue()

    def test_a_save_while_the_screens_are_refreshed_is_sent_soon(self):
        self.shared(self.a).start("grow")
        rounds, now = [], [0]

        def round_(shared, real=gate.Shared.round):
            result = real(shared)
            if rounds:                      # the first round brought something, so the screens are refreshed
                raise SystemExit
            rounds.append(now[0])
            return {"grow": {**result["grow"], "changed": True}}

        def refresh():
            self.path.write_text(self.path.read_text(encoding="utf-8") + "# saved meanwhile\n", encoding="utf-8")

        def sleep(seconds):
            now[0] += seconds
        wait = gate.wait
        with patch.object(gate.Shared, "round", round_), patch.object(tasks, "refresh_outputs", refresh), \
                patch.object(gate, "wait", lambda shared, seen, in_use: wait(shared, seen, in_use, sleep=sleep, clock=lambda: now[0])), \
                self.assertRaises(SystemExit):
            tasks.task_sync_loop()
        self.assertEqual(now[0], gate.LOOK_SECONDS)

    def test_nothing_is_sent_until_a_project_is_shared(self):
        self.assertEqual(self.run_cli()[0], 0)
        self.assertEqual(tasks.next_id("grow"), "GROW-3")
        code, out = self.run_cli("preview", "grow")
        self.assertEqual(code, 0, out)
        self.assertIn("2件", out)
        self.assertEqual((self.asked, self.cloud.users), ([], {}))

    def test_from_start_to_end(self):
        code, out = self.run_cli("start", "grow")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.run_cli("now")[0], 0)
        self.assertIn("● grow", self.run_cli("list")[1])
        self.assertEqual(self.run_cli("status")[0], 0)
        self.assertEqual(self.run_cli("start", "grow")[0], 1)
        self.assertEqual(self.run_cli("end", "grow")[0], 0)
        self.assertEqual(self.cloud.users["me"], {})
        self.assertIn("title: two", self.path.read_text(encoding="utf-8"))

    def test_the_marks_pass_the_usual_check(self):
        self.run_cli("start", "grow")
        out = io.StringIO()
        with redirect_stdout(out), redirect_stderr(out):
            tasks.check()
        self.assertIn("sync_id", self.path.read_text(encoding="utf-8"))
        self.assertNotIn("sync_id", out.getvalue())

    def test_two_pcs_never_get_the_same_number(self):
        self.run_cli("start", "grow")
        other = self.shared(self.b)
        other.join("grow")
        here, there = [tasks.next_id("grow") for _ in range(3)], [other.next_id("grow") for _ in range(3)]
        self.assertEqual(len({*here, *there}), 6)
        self.assertNotIn(None, there)

    def test_a_choice(self):
        self.run_cli("start", "grow")
        other = self.shared(self.b)
        other.join("grow")
        for path, title in ((self.path, "mine"), (self.b / "data/projects/grow.yaml", "theirs")):
            doc = TaskFile(path.read_text(encoding="utf-8"))
            doc.set("GROW-1", "title", title)
            path.write_text(doc.text(), encoding="utf-8")
        other.round()
        code, out = self.run_cli("now")
        self.assertEqual(code, 1)
        self.assertIn("task-sync choose grow GROW-1 'title'", out)
        words = out[out.index("choose grow"):].split()
        self.assertEqual(words[:5], ["choose", "grow", "GROW-1", "'title'", "mine"])
        code = words[5]
        doc = TaskFile((self.b / "data/projects/grow.yaml").read_text(encoding="utf-8"))
        doc.set("GROW-1", "title", "theirs, newer")
        (self.b / "data/projects/grow.yaml").write_text(doc.text(), encoding="utf-8")
        other.round()
        self.run_cli("now")
        failed, out = self.run_cli("choose", "grow", "GROW-1", "title", "mine", code)
        self.assertEqual(failed, 1)
        self.assertIn("もう一度選んで", out)
        self.assertIn("theirs, newer", self.cloud.text())
        code = out[out.index("' mine ") + 7:].split()[0]
        self.assertEqual(self.run_cli("choose", "grow", "GROW-1", "title", "mine", code)[0], 0)
        self.assertEqual(self.run_cli("choose", "grow", "GROW-1", "title", "mine", code)[0], 1)
        other.round()
        self.assertIn("title: mine", (self.b / "data/projects/grow.yaml").read_text(encoding="utf-8"))

    def test_words_for_every_reason(self):
        for why in ("offline", "signed_out", "no_plan", "off", "closed", "already_there", "too_many_projects", "too_large", "full", "secret"):
            self.assertNotEqual(tasks._task_sync_word(why), why)

    def test_wrong_words(self):
        for args in (("start",), ("choose", "grow", "GROW-1", "title", "mine"), ("choose", "grow", "GROW-1", "title", "both", "x"), ("drop",)):
            self.assertEqual(self.run_cli(*args)[0], 1)
        self.assertEqual(self.asked, [])


if __name__ == "__main__":
    unittest.main()
