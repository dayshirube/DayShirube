"""Tasks shared between PCs: every way two PCs can meet, then random work with lost answers, crashes and old copies.

FIRST and SEEDS choose the random runs (FIRST=1000 SEEDS=250). bridge-cloud runs this file against the real gateway code
by replacing CLOUD.
"""
import datetime as dt
import os
import random
import sys
import tempfile
import unittest
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / "tools"), str(Path(__file__).resolve().parent)]
import task_sync as c
from task_sync_file import TaskFile, Unreadable, encode
from task_sync_gate import Gate, Offline, Stopped
from task_sync_stand_in import StandIn

CLOUD = StandIn

c.DURABLE = False
BASE = """id: grow
prefix: GROW
name: Growth
goal: ship      # keep this comment
members: [田中]
links: []
tasks:
  - id: GROW-1
    title: "見積書: 確認"
    status: todo
    # a note the person wrote
    due: 2027-01-08
    requirements: |
      line one
      # not a comment
    next_action: call
    links:
      - {title: spec, url: "https://example.com/spec"}
      - {title: draft, path: /Users/someone/draft.md}
    log:
      - date: 2026-12-01
        note: "first"
  - id: GROW-2
    title: second
    status: doing
    parent: GROW-1
    log: []
"""


class Crash(Exception):
    pass


class Link(Gate):
    """The way to the gateway. Requests or answers can be lost."""

    def __init__(self, cloud, user):
        super().__init__(self.send)
        self.cloud, self.user, self.down, self.rng, self.loss, self.lose_answer = cloud, user, False, None, 0, False

    def units(self):
        self.fresh()
        return super().units()

    def send(self, body):
        if self.down or (self.rng and self.rng.random() < self.loss):
            raise Offline
        answer = self.cloud.answer(self.user, body)
        if self.lose_answer or (self.rng and self.rng.random() < self.loss):
            self.lose_answer = False
            raise Offline
        return answer


class PC:
    def __init__(self, root, name, cloud, clock, user="me"):
        self.dir, self.link, self.clock, self.crash_at, self.user = Path(root) / name, Link(cloud, user), clock, None, user
        (self.dir / "data/projects").mkdir(parents=True)
        self.path = self.dir / "data/projects/grow.yaml"
        cloud.active.add(user)
        self.restart()

    def restart(self, **options):
        self.c = c.Client(self.dir, "grow", self.link, clock=lambda: self.clock[0], hook=self.hook, **options)

    def hook(self, at):
        if self.crash_at and self.crash_at(at):
            raise Crash(at)

    @property
    def doc(self):
        return TaskFile(self.path.read_text(encoding="utf-8"))

    def edit(self, task, **fields):
        doc = self.doc
        for name, value in fields.items():
            doc.set(task, name, encode(value))
        self.path.write_text(doc.text(), encoding="utf-8")

    def log(self, task, *notes):
        doc = self.doc
        doc.add_logs(task, [encode({"date": dt.date(2026, 12, 27), "note": note}) for note in notes])
        self.path.write_text(doc.text(), encoding="utf-8")

    def create(self, title, number=None, **fields):
        doc = self.doc
        task = number or f"GROW-{max([int(i.split('-')[1]) for i in doc.ids], default=0) + 1}"
        doc.add(task, encode({"title": title, "status": "todo", **fields}), [])
        self.path.write_text(doc.text(), encoding="utf-8")
        return task

    def drop(self, task):
        doc = self.doc
        doc.remove(task)
        self.path.write_text(doc.text(), encoding="utf-8")

    def notes(self, task):
        return sorted(e["note"] for e in self.doc.task(task).get("log") or [])

    def view(self):
        doc = self.doc
        return {t: (c.shared(doc.task(t)), sorted(map(c.digest, encode(doc.task(t).get("log") or [])))) for t in doc.ids}


class Scenario(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.now, self.cloud = [1_798_000_000.0], CLOUD()
        self.a, self.b = (PC(temp.name, n, self.cloud, self.now) for n in ("mac", "win"))
        self.a.path.write_text(BASE, encoding="utf-8")
        self.a.c.start()
        self.a.c.sync()
        self.b.c.join()
        self.b.c.sync()
        self.later()

    def later(self, seconds=3600):
        self.now[0] += seconds

    def both(self, times=2):
        for _ in range(times):
            self.a.c.sync()
            self.b.c.sync()

    def same(self):
        a, b = self.a.view(), self.b.view()
        self.assertEqual(a, b)
        self.assertEqual((self.a.c.state["held"], self.b.c.state["held"]), ({}, {}))

    def test_second_pc_gets_everything_but_local_paths_and_people(self):
        self.same()
        self.assertEqual(self.b.doc.task("GROW-1")["due"], dt.date(2027, 1, 8))
        self.assertNotIn("draft", self.b.path.read_text(encoding="utf-8"))
        self.assertNotIn("draft", self.cloud.text())
        self.assertNotIn("田中", self.cloud.text())
        lines = self.a.path.read_text(encoding="utf-8").splitlines(True)
        self.assertEqual("".join(l for l in lines if c.MARK not in l), BASE)     # nothing else here is touched
        self.assertEqual(len(lines) - len(BASE.splitlines()), 2)

    def test_different_tasks_and_different_fields(self):
        self.a.edit("GROW-1", due=dt.date(2027, 2, 1))
        self.a.edit("GROW-2", status="done")
        self.b.edit("GROW-1", next_action="mail")
        self.both()
        self.same()
        task = self.a.doc.task("GROW-1")
        self.assertEqual((task["due"], task["next_action"]), (dt.date(2027, 2, 1), "mail"))
        text = self.a.path.read_text(encoding="utf-8")
        self.assertIn("# a note the person wrote", text)
        self.assertIn("draft.md", text)

    def test_logs_from_both_sides(self):
        self.a.log("GROW-1", "from a")
        self.b.log("GROW-1", "from b")
        self.both()
        self.same()
        self.assertEqual(self.a.notes("GROW-1"), ["first", "from a", "from b"])

    def test_same_field_same_value(self):
        for pc in (self.a, self.b):
            pc.edit("GROW-1", status="done")
        self.both()
        self.same()

    def test_same_field_different_value_waits_for_a_choice(self):
        for choice, expected in (("mine", "from b"), ("theirs", "from a again")):
            with self.subTest(choice):
                self.a.edit("GROW-1", next_action="from a" if choice == "mine" else "from a again")
                self.b.edit("GROW-1", next_action="from b" if choice == "mine" else "from b again")
                self.b.log("GROW-1", "still flows " + choice)
                self.both()
                held = self.b.c.state["held"]["GROW-1"]["next_action"]
                self.assertEqual((held["mine"][:6], held["theirs"][:6]), ("from b", "from a"))
                self.assertIn("still flows " + choice, self.a.notes("GROW-1"))
                self.b.c.resolve("GROW-1", "next_action", choice)
                self.both()
                self.same()
                self.assertEqual(self.a.doc.task("GROW-1")["next_action"], expected)
                self.later()

    def test_deleted_here_edited_there(self):
        for choice in ("theirs", "mine"):
            with self.subTest(choice):
                self.a.edit("GROW-2", status="waiting" if choice == "theirs" else "todo")
                self.a.c.sync()
                self.b.drop("GROW-2")
                self.b.c.sync()
                self.assertIn("GROW-2", self.a.doc.ids)
                self.assertEqual(self.b.c.state["held"]["GROW-2"][c.WHOLE]["mine"], "deleted")
                self.b.c.resolve("GROW-2", c.WHOLE, choice)
                self.both()
                self.same()
                self.assertEqual("GROW-2" in self.a.doc.ids, choice == "theirs")
                self.later()

    def test_edited_here_deleted_there(self):
        self.a.drop("GROW-2")
        self.b.edit("GROW-2", status="waiting")
        self.b.log("GROW-2", "worked on it")
        self.a.c.sync()
        self.b.c.sync()
        self.assertEqual(self.b.c.state["held"]["GROW-2"][c.WHOLE]["theirs"], "deleted")
        self.b.c.resolve("GROW-2", c.WHOLE, "mine")
        self.both()
        self.same()
        self.assertEqual(self.a.notes("GROW-2"), ["worked on it"])

    def test_plain_deletion_and_text_removed_from_the_cloud(self):
        self.a.log("GROW-1", "very private words")
        self.both()
        self.a.drop("GROW-1")
        self.both()
        self.same()
        self.assertNotIn("GROW-1", self.b.doc.ids)
        self.assertNotIn("very private words", self.cloud.text())

    def test_lost_answer_is_not_a_second_entry(self):
        self.a.log("GROW-1", "once")
        self.a.create("made once")
        self.a.c._pull()                    # the pull succeeds, then the first commit loses its answer
        self.a.link.lose_answer = True
        with self.assertRaises(Offline):
            self.a.c._push()
        self.a.restart()
        self.both()
        self.same()
        self.assertEqual(self.b.notes("GROW-1").count("once"), 1)
        self.assertEqual(sum(self.b.doc.task(t)["title"] == "made once" for t in self.b.doc.ids), 1)

    def test_offline_work_is_sent_later(self):
        self.b.link.down = True
        self.b.edit("GROW-1", status="doing")
        self.b.log("GROW-1", "on the train")
        with self.assertRaises(Offline):
            self.b.c.sync()
        self.b.link.down = False
        self.both()
        self.same()
        self.assertIn("on the train", self.a.notes("GROW-1"))

    def test_same_number_on_both_pcs(self):
        a, b = self.a.create("from a"), self.b.create("from b")
        self.assertEqual(a, b)
        child = self.b.create("child of b", parent=b)
        self.a.create("child of a", parent=a)
        self.both()
        self.same()
        doc = self.a.doc
        ids = {doc.task(t)["title"]: t for t in doc.ids}
        self.assertEqual(ids["from a"], a)
        self.assertNotEqual(ids["from b"], b)
        self.assertEqual(doc.task(ids["child of a"])["parent"], ids["from a"])
        self.assertEqual(doc.task(ids["child of b"])["parent"], ids["from b"], child)

    def test_a_number_used_again_after_a_deletion_is_another_task(self):
        self.a.edit("GROW-2", next_action="written on a")
        self.a.c.sync()
        self.b.drop("GROW-2")
        self.assertEqual(self.b.create("unrelated"), "GROW-2")
        self.both()
        self.assertEqual(self.a.doc.task("GROW-2")["title"], "second")
        self.b.c.resolve("GROW-2", c.WHOLE, "theirs")
        self.both()
        self.same()
        titles = [self.b.doc.task(t)["title"] for t in self.b.doc.ids]
        self.assertEqual(sorted(titles), ["second", "unrelated", "見積書: 確認"])
        self.assertEqual(self.b.doc.task("GROW-2")["next_action"], "written on a")

    def test_reserved_numbers_do_not_meet(self):
        first = {pc.create(f"t{i}{pc.dir.name}", pc.c.next_id()) for pc in (self.a, self.b) for i in range(8)}
        self.assertEqual(len(first), 16)
        self.both()
        self.same()
        self.assertEqual(self.a.c.state["renumbered"], {})

    def test_an_old_copy_saved_over_a_fresh_change_is_noticed(self):
        self.a.edit("GROW-1", next_action="new plan")
        self.a.log("GROW-1", "why")
        self.a.create("brand new")
        self.a.c.sync()
        opened = self.b.path.read_text(encoding="utf-8")       # an editor holds this text
        self.b.c.sync()
        self.b.path.write_text(opened.replace("status: doing", "status: waiting"), encoding="utf-8")
        self.b.c.sync()
        held = self.b.c.state["held"]
        self.assertEqual(held["GROW-1"]["next_action"]["why"], "maybe_old_copy")
        self.assertEqual(held["GROW-3"][c.WHOLE]["why"], "maybe_old_copy")
        self.assertIn("why", self.b.notes("GROW-1"))
        self.b.c.resolve("GROW-1", "next_action", "theirs")
        self.b.c.resolve("GROW-3", c.WHOLE, "theirs")
        self.both()
        self.same()
        self.assertEqual(self.a.doc.task("GROW-1")["next_action"], "new plan")
        self.assertEqual(self.a.doc.task("GROW-2")["status"], "waiting")

    def test_an_old_copy_saved_over_a_changed_number(self):
        self.a.create("from a")
        self.b.create("from b")
        self.a.c.sync()
        opened = self.b.path.read_text(encoding="utf-8")
        self.b.c.sync()
        self.b.path.write_text(opened, encoding="utf-8")
        self.both()
        for task, held in list(self.b.c.state["held"].items()):
            for name in list(held):
                self.b.c.resolve(task, name, "theirs")
        self.both()
        self.same()
        self.assertEqual(sorted(self.a.doc.task(t)["title"] for t in self.a.doc.ids)[:2], ["from a", "from b"])

    def test_a_deleted_task_brought_back_by_an_old_copy_is_not_a_new_one(self):
        for choice, left in (("mine", True), ("theirs", False)):
            with self.subTest(choice):
                self.later()
                opened = self.b.path.read_text(encoding="utf-8")
                self.a.drop("GROW-2")
                self.both(1)
                self.assertNotIn("GROW-2", self.b.doc.ids)
                self.b.path.write_text(opened, encoding="utf-8")
                self.later()
                self.both(1)
                self.assertNotIn("GROW-2", self.a.doc.ids)
                self.b.c.resolve("GROW-2", c.WHOLE, choice)
                self.both()
                self.same()
                self.assertEqual([self.a.doc.task(t)["title"] for t in self.a.doc.ids].count("second"), int(left))

    def test_an_edit_right_after_a_crash_does_not_undo_the_other_pc(self):
        for at in ("journal", "file"):
            with self.subTest(at):
                self.a.edit("GROW-1", next_action=f"plan {at}")
                self.a.log("GROW-1", f"why {at}")
                self.a.c.sync()
                self.b.crash_at = lambda now: now == at
                with self.assertRaises(Crash):
                    self.b.c.sync()
                self.b.crash_at = None
                self.b.edit("GROW-2", status=f"after {at}")
                self.b.restart()
                self.later()
                self.both()
                self.same()
                self.assertEqual(self.a.doc.task("GROW-1")["next_action"], f"plan {at}")
                self.assertEqual(self.a.notes("GROW-1").count(f"why {at}"), 1)

    def test_choosing_right_after_a_crash_does_not_double_the_log(self):
        self.a.edit("GROW-1", next_action="a")
        self.b.edit("GROW-1", next_action="b")
        self.both(1)
        self.a.log("GROW-1", "only once")
        self.a.c.sync()
        self.b.crash_at = lambda now: now == "file"
        with self.assertRaises(Crash):
            self.b.c.sync()
        self.b.crash_at = None
        self.b.restart()
        self.b.c.resolve("GROW-1", "next_action", "mine")
        self.both()
        self.same()
        self.assertEqual(self.a.notes("GROW-1").count("only once"), 1)

    def test_choosing_while_an_answer_is_missing_does_not_send_twice(self):
        self.a.drop("GROW-2")
        self.a.c.sync()
        self.b.edit("GROW-2", status="waiting")
        self.b.c.sync()
        self.b.create("made once")
        self.b.c._pull()
        self.b.link.lose_answer = True
        with self.assertRaises(Offline):
            self.b.c._push()
        self.b.c.resolve("GROW-2", c.WHOLE, "mine")
        self.both()
        self.same()
        self.assertEqual(sorted(self.a.doc.task(t)["title"] for t in self.a.doc.ids), ["made once", "second", "見積書: 確認"])

    def test_an_old_copy_after_a_crash_is_noticed_too(self):
        self.b.c.sync()
        self.a.edit("GROW-1", next_action="new plan")
        self.a.c.sync()
        opened = self.b.path.read_text(encoding="utf-8")
        self.b.crash_at = lambda now: now == "state"
        with self.assertRaises(Crash):
            self.b.c.sync()
        self.b.crash_at = None
        self.b.path.write_text(opened, encoding="utf-8")
        self.b.restart()
        self.b.c.sync()
        self.assertEqual(self.b.c.state["held"]["GROW-1"]["next_action"]["why"], "maybe_old_copy")

    def test_what_arrived_before_a_crash_is_still_remembered(self):
        self.a.edit("GROW-1", next_action="new plan")
        self.a.c.sync()
        opened = self.b.path.read_text(encoding="utf-8")
        self.b.crash_at = lambda now: now == "file"
        with self.assertRaises(Crash):
            self.b.c.sync()
        self.b.crash_at = None
        self.b.restart()
        self.b.c.sync()                                # the journal knows which values had only just arrived
        self.b.path.write_text(opened, encoding="utf-8")
        self.b.c.sync()
        self.assertEqual(self.b.c.state["held"]["GROW-1"]["next_action"]["why"], "maybe_old_copy")

    def test_choosing_after_the_number_went_to_another_task(self):
        self.a.edit("GROW-2", next_action="a")
        self.b.edit("GROW-2", next_action="b")
        self.both(1)
        self.b.drop("GROW-2")
        self.assertEqual(self.b.create("unrelated"), "GROW-2")
        self.b.c.resolve("GROW-2", "next_action", "theirs")
        self.b.c.sync()
        if "GROW-2" in self.b.c.state["held"]:
            self.b.c.resolve("GROW-2", c.WHOLE, "theirs")
        self.both()
        self.same()
        doc = self.a.doc
        fields = {doc.task(t)["title"]: doc.task(t).get("next_action") for t in doc.ids}
        self.assertEqual((fields["second"], fields["unrelated"]), ("a", None))

    def test_many_deletions_chosen_one_by_one_go_through(self):
        opened = self.b.path.read_text(encoding="utf-8")
        made = [self.a.create(f"t{i}") for i in range(6)]
        self.both(1)
        self.b.path.write_text(opened, encoding="utf-8")
        self.b.c.sync()
        self.assertEqual(sorted(self.b.c.state["held"]), sorted(made))
        for task in made:
            self.b.c.resolve(task, c.WHOLE, "mine")
        self.both()
        self.same()
        self.assertEqual(len(self.a.doc.ids), 2)

    def test_brought_back_on_both_sides_merges(self):
        third = PC(self.a.dir.parent, "third", self.cloud, self.now)
        third.c.join()
        third.c.sync()
        third.log("GROW-2", "sent before the deletion")
        third.c.sync()                                 # b has not seen this entry
        self.a.c.sync()
        self.a.drop("GROW-2")
        for pc, field in ((self.b, "next_action"), (third, "resume_note")):
            pc.edit("GROW-2", **{field: "kept"})
            pc.log("GROW-2", f"note about {field}")
        self.a.c.sync()
        for pc in (self.b, third):
            pc.c.sync()
            pc.c.resolve("GROW-2", c.WHOLE, "mine")
        for pc in (self.b, third, self.b, third):
            pc.c.sync()
        self.both()
        self.same()
        self.assertEqual(self.b.view(), third.view())
        task = third.doc.task("GROW-2")
        self.assertEqual((task["next_action"], task["resume_note"], len(task["log"])), ("kept", "kept", 3))

    def test_brought_back_by_a_pc_that_knew_less(self):
        third = PC(self.a.dir.parent, "third", self.cloud, self.now)
        third.c.join()
        third.c.sync()
        self.a.edit("GROW-2", next_action="mine")
        third.edit("GROW-2", resume_note="from the third")
        third.log("GROW-2", "from the third too")
        third.c.sync()
        self.b.drop("GROW-2")                      # b saw neither, so it asks, and deletes anyway
        self.b.c.sync()
        self.b.c.resolve("GROW-2", c.WHOLE, "mine")
        self.b.c.sync()
        self.a.c.sync()                            # a edited it, and never saw what the third PC wrote
        self.a.c.resolve("GROW-2", c.WHOLE, "mine")
        self.a.c.sync()
        for _ in range(2):
            third.c.sync()
            self.both()
        self.same()
        self.assertEqual(self.a.view(), third.view())
        task = self.a.doc.task("GROW-2")
        self.assertEqual((task["next_action"], task["resume_note"]), ("mine", "from the third"))
        self.assertEqual(self.a.notes("GROW-2"), ["from the third too"])

    def test_taken_back_during_a_crash_and_deleted_elsewhere_is_one_task(self):
        self.a.log("GROW-2", "only once")
        self.a.c.sync()
        self.b.drop("GROW-2")
        self.b.c.sync()
        self.b.crash_at = lambda now: now == "file"
        with self.assertRaises(Crash):
            self.b.c.resolve("GROW-2", c.WHOLE, "theirs")
            self.b.c.sync()
        self.b.crash_at = None
        self.b.edit("GROW-1", next_action="typed after the crash")
        self.b.restart()
        self.a.drop("GROW-2")
        self.a.c.sync()
        self.b.c.sync()
        self.assertNotIn("GROW-3", self.b.doc.ids)
        self.b.c.resolve("GROW-2", c.WHOLE, "mine")
        self.both()
        self.same()
        self.assertEqual(self.a.doc.ids.count("GROW-2"), 1)
        self.assertEqual(self.a.notes("GROW-2"), ["only once"])

    def test_tasks_written_on_one_line(self):
        head = BASE[:BASE.index("  - id: GROW-1")]
        one = '  - {id: GROW-1, title: "料金: 表", status: doing, due: 2026-12-22, next_action: 表に入れる}   # 田中さん\n'
        two = "  - {id: GROW-2, title: second, status: todo,\n     due: 2027-01-01}\n\n  # the end\n"
        for text in (head + one + two, (head + one + two).replace("\n", "\r\n")):
            with self.subTest(crlf="\r" in text):
                doc = TaskFile(text)
                self.assertEqual(doc.text(), text)
                before = doc.task("GROW-1")
                doc.set("GROW-1", "priority", "high")
                doc.add_logs("GROW-2", [encode({"date": dt.date(2026, 12, 28), "note": "asked"})])
                again = TaskFile(doc.text())
                self.assertEqual(again.task("GROW-1"), {**before, "priority": "high"})
                self.assertEqual(again.task("GROW-2")["due"], dt.date(2027, 1, 1))
                self.assertEqual([e["note"] for e in again.task("GROW-2")["log"]], ["asked"])
                for kept in ("# 田中さん", "  # the end", "goal: ship      # keep this comment"):
                    self.assertIn(kept, doc.text())
                self.assertEqual("\r\n" in doc.text(), "\r" in text)
        for text in (head + "  - {id: GROW-1,   # why\n     title: a}\n", head.replace("tasks:\n", "tasks: [{id: GROW-1, title: a}]\n")):
            with self.assertRaises(Unreadable):
                TaskFile(text)

    def test_sharing_tasks_written_on_one_line(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.a, self.b = (PC(temp.name, n, self.cloud, self.now, "someone") for n in ("mac", "win"))
        self.a.path.write_text(BASE[:BASE.index("  - id: GROW-1")]
                               + "  - {id: GROW-1, title: 料金表, status: todo, due: 2026-12-22}\n"
                               + "  - {id: GROW-2, title: second, status: todo}\n", encoding="utf-8")
        self.a.c.start()
        self.a.c.sync()
        self.b.c.join()
        self.both()
        self.same()
        self.assertEqual((self.b.doc.task("GROW-1")["title"], self.b.doc.task("GROW-1")["due"]), ("料金表", dt.date(2026, 12, 22)))
        self.b.edit("GROW-1", title="新しい料金表")
        self.a.edit("GROW-1", priority="high")
        self.a.log("GROW-2", "asked")
        self.both()
        self.same()
        self.assertEqual((self.a.doc.task("GROW-1")["title"], self.b.doc.task("GROW-1")["priority"]), ("新しい料金表", "high"))

    def test_damaged_file_sends_nothing(self):
        before = self.cloud.writes
        good = self.b.path.read_text(encoding="utf-8")
        for bad in ("", "tasks: [", good.replace("GROW-2", "GROW-1"), None):
            self.b.path.unlink() if bad is None else self.b.path.write_text(bad, encoding="utf-8")
            with self.assertRaises(c.Paused):
                self.b.c.sync()
        self.b.path.write_text(good, encoding="utf-8")
        for i in range(6):
            self.b.create(f"t{i}")
        self.both()
        self.b.path.write_text(good, encoding="utf-8")
        self.later()
        with self.assertRaisesRegex(c.Paused, "many_gone"):
            self.b.c.sync()
        self.assertGreater(self.cloud.writes, before)
        self.assertEqual(len(self.a.doc.ids), 8)

    def test_secret_stays_here_until_it_is_removed(self):
        self.a.restart(secret=lambda text: "hunter2" in text)
        self.a.log("GROW-1", "password hunter2")
        self.a.edit("GROW-2", status="done")
        self.assertEqual(self.a.c.sync()["blocked"], {"GROW-1": "secret"})
        self.b.c.sync()
        self.assertNotIn("hunter2", self.cloud.text())
        self.assertEqual(self.b.doc.task("GROW-2")["status"], "done")

    def test_old_log_stays_on_the_first_pc(self):
        with tempfile.TemporaryDirectory() as root:
            pcs = [PC(root, n, self.cloud, self.now, "you") for n in ("one", "two")]
            pcs[0].path.write_text(BASE, encoding="utf-8")
            pcs[0].log("GROW-1", *(f"n{i}" for i in range(60)))
            self.assertEqual(pcs[0].c.preview()["logs_kept_here"], 41)
            pcs[0].c.start()
            pcs[0].c.sync()
            pcs[1].c.join()
            pcs[1].c.sync()
            self.assertEqual(len(pcs[1].notes("GROW-1")), c.FIRST_LOGS)
            pcs[1].log("GROW-1", *(f"m{i}" for i in range(100)))
            pcs[1].c.sync()
            pcs[0].c.sync()
            self.assertEqual((len(pcs[0].notes("GROW-1")), len(pcs[1].notes("GROW-1"))), (161, 120))

    def test_who_may_ask(self):
        other = PC(self.a.dir, "x", self.cloud, self.now, "other")
        with self.assertRaises(KeyError):
            other.c.join()                 # another person's project does not exist for them
        self.cloud.active.discard("me")
        self.a.edit("GROW-1", status="done")
        before = self.a.path.read_text(encoding="utf-8")
        with self.assertRaises(Stopped):
            self.a.c.sync()
        self.assertEqual(self.a.path.read_text(encoding="utf-8"), before)
        self.cloud.active.add("me")
        self.both()
        self.same()

    def test_ended_and_shared_again_is_not_taken_for_the_same_one(self):
        self.a.link.close(self.a.c.state["unit"])
        self.a.c.store.unlink()
        self.a.restart()
        self.a.create("only in the new one", "GROW-3")
        self.a.c.start()
        self.a.c.sync()
        self.b.edit("GROW-1", next_action="written for the old one")
        before = self.b.path.read_text(encoding="utf-8")
        with self.assertRaises((c.Paused, c.Refused)):
            self.b.c.sync()
        self.assertEqual(self.b.path.read_text(encoding="utf-8"), before)
        self.assertNotIn("written for the old one", self.cloud.text())

    def test_sharing_ended_elsewhere_keeps_the_file(self):
        self.b.edit("GROW-1", status="done")
        self.a.link.close(self.a.c.state["unit"])
        before = self.b.path.read_text(encoding="utf-8")
        with self.assertRaises((c.Paused, c.Refused)):
            self.b.c.sync()
        self.assertEqual(self.b.path.read_text(encoding="utf-8"), before)
        self.assertNotIn("second", self.cloud.text())

    def test_a_choice_counts_only_for_the_values_that_were_shown(self):
        self.a.edit("GROW-1", next_action="from a")
        self.b.edit("GROW-1", next_action="from b")
        self.both()
        code = self.b.c.shown()["GROW-1"]["next_action"]["code"]
        self.a.edit("GROW-1", next_action="newer")
        self.a.c.sync()
        self.b.c.sync()
        self.assertFalse(self.b.c.resolve("GROW-1", "next_action", "mine", code))
        code = self.b.c.shown()["GROW-1"]["next_action"]["code"]
        self.b.edit("GROW-1", next_action="typed after looking")
        self.assertFalse(self.b.c.resolve("GROW-1", "next_action", "theirs", code))
        self.assertEqual(self.b.doc.task("GROW-1")["next_action"], "typed after looking")
        self.assertTrue(self.b.c.resolve("GROW-1", "next_action", "mine", self.b.c.shown()["GROW-1"]["next_action"]["code"]))
        self.both()
        self.same()
        self.assertEqual(self.a.doc.task("GROW-1")["next_action"], "typed after looking")

    def test_a_deletion_chosen_before_another_edit(self):
        self.a.edit("GROW-2", next_action="keep")
        self.b.drop("GROW-2")
        self.both()
        code = self.b.c.shown()["GROW-2"][c.WHOLE]["code"]
        self.a.edit("GROW-2", next_action="edited again")
        self.a.c.sync()
        self.b.c.sync()
        self.assertFalse(self.b.c.resolve("GROW-2", c.WHOLE, "mine", code))
        self.assertEqual(self.a.doc.task("GROW-2")["next_action"], "edited again")

    def test_numbers_run_out_quietly(self):
        while self.a.c.next_id():
            pass
        self.assertIsNone(self.a.c.next_id())
        self.a.c.sync()
        self.assertRegex(self.a.c.next_id(), r"^GROW-[0-9]+$")

    def test_will_not_start_over_something_that_exists(self):
        third = PC(self.a.dir, "y", self.cloud, self.now)
        third.path.with_name("mine.yaml").write_text(BASE.replace("id: grow", "id: mine"), encoding="utf-8")
        with self.assertRaisesRegex(c.Paused, "already_here"):
            third.c.join()
        (third.dir / ".git").mkdir()
        (third.dir / ".git/config").write_text('[remote "origin"]\n')
        with self.assertRaisesRegex(c.Paused, "git_sync"):
            third.c.join()


class World:
    """Random work on several PCs. Every value written is unique, so any that vanishes unseen can be named."""

    FIELDS = ("next_action", "waiting_for", "resume_note")

    def __init__(self, root, seed, pcs=2, steps=60):
        self.r, self.now, self.cloud = random.Random(seed), [1_798_000_000.0], CLOUD()
        self.pcs = [PC(root, f"pc{i}", self.cloud, self.now) for i in range(pcs)]
        self.values, self.known_gone, self.count = {}, set(), 0
        self.pcs[0].path.write_text(BASE, encoding="utf-8")
        self.pcs[0].c.start()
        for pc in self.pcs:
            if pc is not self.pcs[0]:
                pc.c.join()
            pc.c.sync()
        self.stats = {"held": 0, "crash": 0, "offline": 0, "renumbered": 0, "old_copy": 0}
        for _ in range(steps):
            self.now[0] += self.r.choice((5, 60, 900))
            self.step(self.r.choice(self.pcs))
        self.settle()

    def unique(self, kind):
        self.count += 1
        self.values[f"{kind}{self.count}"] = kind
        return f"{kind}{self.count}"

    def seen(self, pc, task):
        """What a person looking at this task on this PC knows is there."""
        value = pc.doc.task(task)
        return {str(value.get(f)) for f in (*self.FIELDS, "title")} | set(pc.notes(task))

    def step(self, pc):
        ids, kind = pc.doc.ids, self.r.random()
        if kind < .30 and ids:
            self.change(pc, self.r.choice(ids))
        elif kind < .42 and ids:
            pc.log(self.r.choice(ids), self.unique("note"))
        elif kind < .54:
            fields = {"parent": self.r.choice(ids)} if ids and self.r.random() < .5 else {}
            pc.create(self.unique("title"), None if self.r.random() < .6 or pc.link.down else self.number(pc), **fields)
        elif kind < .57 and len(ids) > 1:
            task = self.r.choice(ids)
            self.known_gone |= self.seen(pc, task)
            pc.drop(task)
        elif kind < .64 and ids:
            opened = pc.path.read_text(encoding="utf-8")
            self.sync(pc)
            if pc.path.read_text(encoding="utf-8") != opened:
                self.stats["old_copy"] += 1
                pc.path.write_text(opened, encoding="utf-8")
                self.now[0] += 20
                self.sync(pc, calm=True)
        elif kind < .72:
            self.choose(pc)
        else:
            self.sync(pc)

    def number(self, pc):
        pc.link.rng = None
        return pc.c.next_id()

    def change(self, pc, task):
        name = self.r.choice(self.FIELDS)
        self.known_gone.add(str(pc.doc.task(task).get(name)))
        pc.edit(task, **{name: self.unique("v")})

    def sync(self, pc, calm=False):
        pc.link.rng, pc.link.loss = (None if calm else self.r), .06
        chance = 0 if calm else .04
        pc.crash_at = lambda at: self.r.random() < chance
        try:
            pc.c.sync()
        except Offline:
            self.stats["offline"] += 1
        except Crash:
            self.stats["crash"] += 1
        finally:
            pc.crash_at, pc.link.rng = None, None
            pc.restart()

    def choose(self, pc, choice=None):
        for task, held in list(pc.c.state["held"].items()):
            for name in list(held):
                now = pc.c.state["held"].get(task, {}).get(name)
                if not now:
                    continue
                self.stats["held"] += 1
                code, gone = pc.c.shown()[task][name]["code"], set()
                pick = choice or self.r.choice(("mine", "theirs"))
                lost = now["theirs" if pick == "mine" else "mine"]
                if name != c.WHOLE:
                    current = pc.doc.task(task).get(name) if task in pc.doc.ids else None
                    gone.add(str(lost if pick == "mine" else current))
                elif lost == "edited":          # a deletion was chosen over whatever the other side had
                    for other in self.pcs:
                        if task in other.doc.ids:
                            gone |= self.seen(other, task)
                if pc.c.resolve(task, name, pick, code):
                    self.known_gone |= gone

    def settle(self):
        for _ in range(12):
            for pc in self.pcs:
                pc.link.rng = pc.crash_at = None
                pc.c.sync()
                self.choose(pc)
            views = [pc.view() for pc in self.pcs]
            if all(v == views[0] for v in views) and not any(pc.c.state["held"] or pc.c.state["outbox"] for pc in self.pcs):
                before = self.cloud.writes
                for pc in self.pcs:
                    pc.c.sync()
                if self.cloud.writes == before:
                    break
        self.stats["renumbered"] = sum("番号を" in n for t in self.pcs[0].doc.ids for n in self.pcs[0].notes(t))

    def problems(self):
        found, views = [], [pc.view() for pc in self.pcs]
        if any(v != views[0] for v in views):
            found.append("the PCs differ")
        text = [str(value) for _, value in ((t, self.pcs[0].doc.task(t)) for t in self.pcs[0].doc.ids)]
        for value, kind in self.values.items():
            times = sum(t.count(f"'{value}'") for t in text)
            if times > 1:
                found.append(f"{value} appears {times} times")
            if times == 0 and value not in self.known_gone:
                found.append(f"{value} was lost without anyone choosing it")
        return found


class RandomWork(unittest.TestCase):
    def test_nothing_is_lost_or_doubled(self):
        seeds = int(os.environ.get("SEEDS", "10"))
        start = int(os.environ.get("FIRST", "0"))
        total = {}
        for seed in range(start, start + seeds):
            with self.subTest(seed=seed), tempfile.TemporaryDirectory() as root:
                world = World(root, seed, pcs=2 + seed % 2)
                for k, v in world.stats.items():
                    total[k] = total.get(k, 0) + v
                self.assertEqual(world.problems(), [])
        print(f"\n{seeds} runs from {start}: {total}")


if __name__ == "__main__":
    unittest.main()
