"""Research ahead of the person's work: choosing the questions (tools/look_ahead.py) and running them (tools/spare_queue.py)."""
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import look_ahead as la
import spare_queue as sq

FAKE = """#!{python}
import json, sys
open({log!r}, "a").write(json.dumps([sys.argv[1:], sys.stdin.read()]) + "\\n")
print(json.dumps({event!r}))
"""


def task(ident, **more):
    return {"id": ident, "title": f"Title of {ident}", "status": "todo", **more}


class ChooseTest(unittest.TestCase):
    def ids(self, tasks, project=None, looked=None, dates=None):
        project = {"id": "p", "name": "Garden", **(project or {})}
        return [x["id"] for x in la.candidates([(project, t) for t in tasks], {"p": "/work"}, looked or {}, dates or {})]

    def test_the_most_pressing_come_first(self):
        tasks = [task("A-1"), task("A-2", priority="high"), task("A-3", next_up=True), task("A-4", status="doing"), task("A-5")]
        self.assertEqual(self.ids(tasks, dates={"A-5": "2026-12-28T10:00"}), ["A-5", "A-4", "A-3", "A-2", "A-1"])
        self.assertEqual(len(self.ids([task(f"A-{i}") for i in range(30)])), la.MAX_TASKS)

    def test_tasks_that_cannot_move_are_left_out(self):
        tasks = [task("A-1"), task("A-2", parent="A-1"), task("A-3", status="waiting"), task("A-4", waiting_for="An answer")]
        self.assertEqual(self.ids(tasks), ["A-2"])
        self.assertEqual(self.ids([task("A-1")], project={"status": "paused"}), [])

    def test_a_task_comes_back_only_after_it_changed(self):
        old = task("A-1", next_action="Compare")
        self.assertEqual(self.ids([old], looked={"A-1": la.stamp(old)}), [])
        self.assertEqual(self.ids([{**old, "next_action": "Decide"}], looked={"A-1": la.stamp(old)}), ["A-1"])

    def test_the_ai_is_not_told_the_path(self):
        rows = la.candidates([({"id": "p", "name": "Garden"}, task("A-1"))], {"p": "/work/garden"}, {}, {})
        self.assertNotIn("/work", la.message(rows, True))
        self.assertIn('"folder": true', la.message(rows, True))
        self.assertNotIn("files だけ", la.message(rows, True))
        self.assertIn("files だけ", la.message(rows, False))


class ParseTest(unittest.TestCase):
    ROWS = [{"id": f"A-{i}", "title": f"T{i}", "folder": "/work" if i != 2 else "", "stamp": "s"} for i in range(1, 6)]

    def parse(self, jobs, skip=(), web=True, wrap="{}"):
        text = json.dumps({"jobs": jobs, "skip": list(skip)}, ensure_ascii=False)
        return la.parse(wrap.replace("{}", text), self.ROWS, ["佐藤", "Garden"], web)

    def test_questions_take_the_folder_from_the_task(self):
        jobs, judged, refused = self.parse([{"task": "A-1", "where": "files", "ask": "Which parts?", "folder": "/etc"},
                                            {"task": "A-2", "where": "web", "ask": "Compare the licences"}], ["A-3", "A-9"], wrap="Here:\n```json\n{}\n```")
        self.assertEqual(jobs, [{"task": "A-1", "title": "T1", "kind": "files", "folder": "/work", "ask": "Which parts?"},
                                {"task": "A-2", "title": "T2", "kind": "web", "folder": "", "ask": "Compare the licences"}])
        self.assertEqual((judged, refused), (["A-1", "A-2", "A-3"], 0))

    def test_unusable_questions_are_refused(self):
        for job, web in (({"task": "A-2", "where": "files", "ask": "x"}, True), ({"task": "A-1", "where": "web", "ask": "x"}, False),
                         ({"task": "A-1", "where": "shell", "ask": "x"}, True), ({"task": "A-1", "where": "files", "ask": ""}, True),
                         ({"task": "A-1", "where": "files", "ask": "x" * (la.ASK_MAX + 1)}, True)):
            with self.subTest(job=job):
                self.assertEqual(self.parse([job], web=web), ([], [job["task"]], 1))
        self.assertEqual(self.parse([{"task": "A-9", "where": "web", "ask": "x"}, "A-1", {"task": ["A-1"]}]), ([], [], 0))
        self.assertEqual(len(self.parse([{"task": f"A-{i}", "where": "web", "ask": "x"} for i in range(1, 6)])[0]), la.MAX_JOBS)

    def test_a_web_question_names_nobody(self):
        for ask in ("佐藤さんの案と比べる", "garden の料金", "mail a@example.com", "https://intra.example/x を読む", "A-12 の仕様", "~/work/app の構成", "C:\\work"):
            with self.subTest(ask=ask):
                self.assertEqual(self.parse([{"task": "A-1", "where": "web", "ask": ask}])[2], 1)
        self.assertEqual(self.parse([{"task": "A-1", "where": "web", "ask": "TLS 1.3 と AES-256 の対応。A/B テストの手順も"}])[2], 0)
        self.assertEqual(self.parse([{"task": "A-1", "where": "files", "ask": "佐藤さんの案と比べる"}])[2], 0)   # stays on this PC

    def test_an_answer_without_json_is_an_error(self):
        for text in ("", "I cannot", '{"jobs": 3}', '{"skip": []}', "[]"):
            with self.subTest(text=text), self.assertRaises(ValueError):
                la.parse(text, self.ROWS, [], True)


@unittest.skipIf(os.name == "nt", "uses a script as the fake CLI")
class RunTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        (self.root / "work").mkdir()
        self.quota = {"left": 0.9, "reset": time.time() + 5 * 86400, "short": 0.0, "observed": 0}
        self.tasks = [{"id": "A-1", "title": "Choose a database", "folder": str(self.root / "work"), "stamp": "s1"},
                      {"id": "A-2", "title": "Secret plan", "folder": "", "stamp": "s2"}]
        self.spare = self.make()

    def make(self):
        return sq.Spare(self.root, binaries=lambda a: str(self.root / a), quotas=lambda a: self.quota, folders=lambda: [str(self.root / "work")],
                        chats_running=lambda: True, on_pick=lambda text, tasks, agent: la.parse(text, tasks, ["Acme"], agent == "claude")[:2])

    def fake(self, result, **more):
        file = self.root / "claude"
        file.write_text(FAKE.format(python=sys.executable, log=str(self.root / "log"), event={"type": "result", "result": result, **more}), encoding="utf-8")
        file.chmod(0o755)

    def calls(self):
        return [json.loads(line) for line in (self.root / "log").read_text().splitlines()]

    def step(self, now=None):
        started = self.spare.tick(now)
        deadline = time.time() + 10
        while self.spare.running() and time.time() < deadline:
            time.sleep(0.02)
        self.assertFalse(self.spare.running())
        return started

    def pick(self, jobs, skip=()):
        self.fake(json.dumps({"jobs": jobs, "skip": list(skip)}))
        batch = self.spare.look_ahead("CHOOSE", self.tasks, agent="claude", model="sonnet", effort="low")
        self.assertIsNone(self.spare.ahead_state(batch))
        self.assertTrue(self.step())   # although a chat is running and the week has just begun
        return batch

    def test_research_for_a_conversation_runs_with_the_same_limits(self):
        self.fake("- one\n- two\n- three")
        self.quota["short"] = 0.6
        self.spare.look_chat("c-1", "Garden plan", "Compare prices", kind="web", folder="", agent="claude")
        self.assertIsNone(self.step())   # leaves the quota to the person
        self.quota["short"] = 0.0
        self.assertTrue(self.step())     # although a chat is running
        (args, prompt), = self.calls()
        self.assertEqual(args[args.index("--tools") + 1], "WebSearch,WebFetch")
        self.assertIn("Compare prices", prompt)
        self.assertNotIn("Garden plan", prompt)
        self.assertEqual((self.spare.chat_results()["c-1"]["state"], self.spare.results()), ("done", []))
        for wrong in ({"kind": "web", "agent": "codex"}, {"kind": "files", "agent": "claude", "folder": "/elsewhere"}, {"kind": "pick", "agent": "claude"}):
            with self.assertRaises(ValueError):
                self.spare.look_chat("c-1", "T", "Q", **{"folder": "", **wrong})

    def test_from_the_choice_to_the_result(self):
        batch = self.pick([{"task": "A-1", "where": "files", "ask": "Which one fits?"}, {"task": "A-2", "where": "web", "ask": "Compare prices"}])
        self.assertIsNone(self.spare.ahead_state(batch))
        self.assertEqual([(x["kind"], x["task"], x["source"]) for x in self.spare.status()["items"]], [("files", "A-1", "ahead"), ("web", "A-2", "ahead")])
        self.fake("- one\n- two\n- three")
        self.step()
        self.step()
        self.assertEqual(self.spare.ahead_state(batch), {"state": "done", "error": "", "found": 2})
        (choose, first), (files, second), (web, third) = self.calls()
        self.assertEqual((first, choose[choose.index("--tools") + 1]), ("CHOOSE", ""))
        self.assertNotIn("--allowedTools", choose)
        self.assertEqual((files[files.index("--tools") + 1], files[files.index("--model") + 1], files[files.index("--effort") + 1]), ("Read,Grep,Glob", "sonnet", "low"))
        self.assertIn("Read(**/.env)", files)
        self.assertIn("Which one fits?", second)
        self.assertIn("Compare prices", third)
        self.assertNotIn("Secret plan", third)     # the title stays on this PC
        self.assertEqual({r["message"].splitlines()[0] for r in self.spare.results()}, {"A-1 Choose a database", "A-2 Secret plan"})
        self.assertIn("先に調べたこと", sq.text_brief(self.spare.results()))
        self.assertEqual(self.spare.looked(0), {"A-1": "s1", "A-2": "s2"})
        self.assertEqual(self.spare.ahead_waiting(), 2)
        for row, choice in zip(self.spare.results(), ("used", "skipped")):
            self.spare.decide(row["id"], choice)
        self.assertEqual((self.spare.ahead_waiting(), len(self.spare.status()["ahead"])), (0, 1))   # a task keeps what was useful
        self.assertEqual(self.spare._all("SELECT * FROM starts"), [])

    def test_nothing_to_research(self):
        batch = self.pick([], ["A-2"])
        self.assertEqual(self.spare.ahead_state(batch), {"state": "done", "error": "", "found": 0})
        self.assertEqual(self.spare.looked(0), {"A-2": "s2"})   # A-1 was not judged, so it is offered again
        self.assertEqual(self.spare.status()["items"], [])

    def test_failures_are_reported(self):
        self.fake("Sorry")
        batch = self.spare.look_ahead("CHOOSE", self.tasks, agent="claude")
        self.step()
        self.assertEqual(self.spare.ahead_state(batch), {"state": "failed", "error": "調べ物の選び方を読み取れませんでした"})
        self.assertEqual(self.spare.status()["items"], [])
        batch = self.pick([{"task": "A-1", "where": "files", "ask": "x"}])
        self.fake("broken", is_error=True)
        self.step()
        self.assertEqual(self.spare.ahead_state(batch), {"state": "failed", "error": "broken", "found": 1})

    def test_it_leaves_quota_to_the_person(self):
        self.fake("{}")
        batch = self.spare.look_ahead("CHOOSE", self.tasks, agent="claude")
        for change, why in (({"short": 0.5}, "short"), ({"left": 0.1}, "low"), (None, "unknown")):
            before = self.quota
            self.quota = change and {**before, **change}
            self.assertIsNone(self.step())
            self.assertEqual(self.spare.status()["wait"], why)
            self.quota = before
        self.spare.pause(True)
        self.assertIsNone(self.step())
        self.spare.pause(False)
        self.assertIsNone(self.step(time.time() + sq.PICK_WAIT + 1))
        self.assertEqual(self.spare.ahead_state(batch)["state"], "failed")

    def test_leftover_work_still_waits_for_its_own_conditions(self):
        self.spare.add("Review", folder=str(self.root / "work"), agent="claude")
        self.pick([{"task": "A-1", "where": "files", "ask": "x"}])
        self.fake("ok")
        self.assertTrue(self.step())
        self.assertIsNone(self.step())
        self.assertEqual((self.spare.wait, [x["source"] for x in self.spare.status()["items"]]), ("chat", [""]))

    def test_taken_out_or_restarted(self):
        batch = self.spare.look_ahead("CHOOSE", self.tasks, agent="claude")
        row, = self.spare.status()["items"]
        self.assertEqual((row["kind"], row["message"]), ("pick", ""))
        self.spare.remove(row["id"])
        self.assertEqual(self.spare.ahead_state(batch)["state"], "stopped")
        batch = self.spare.look_ahead("CHOOSE", self.tasks, agent="claude")
        self.spare._run_sql("UPDATE items SET state='running'")
        self.make().recover()
        self.assertEqual(self.spare.ahead_state(batch), {"state": "failed", "error": "途中で止まりました"})

    def test_a_folder_that_was_unregistered_is_not_read(self):
        self.pick([{"task": "A-1", "where": "files", "ask": "x"}])
        self.spare.folders = lambda: []
        self.assertIsNone(self.step())
        self.assertEqual([x["state"] for x in self.spare.status()["items"]], ["failed"])

    def test_options_cannot_be_smuggled_in(self):
        for more in ({"agent": "claude-2"}, {"agent": "claude", "model": "--x"}, {"agent": "claude", "effort": "high;x"}):
            with self.subTest(more), self.assertRaises(ValueError):
                self.spare.look_ahead("CHOOSE", self.tasks, **more)
        codex = sq.command("codex", "codex", {"kind": "files", "model": "gpt-x", "effort": "high"}, "/w", Path("/a"))
        self.assertEqual((codex[codex.index("-m") + 1], 'model_reasoning_effort="high"' in codex), ("gpt-x", True))

    def test_an_older_file_gets_the_new_columns(self):
        import sqlite3
        db = sqlite3.connect(self.root / "spare.sqlite3")
        db.executescript(sq.SCHEMA + "INSERT INTO items(message, kind, folder, agent, created) VALUES ('Old', 'web', '', 'claude', 1);")
        db.close()
        self.assertEqual(self.spare.status()["items"][0]["source"], "")


if __name__ == "__main__":
    unittest.main()
