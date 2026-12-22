"""What a chat turn was for and how its AI was chosen (tools/turn_work.py)."""
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import attention
import decide
import turn_work

T = 1_800_000_000
OFFER = "Done.\n```choices\nWhat next?\n- Check the screen\n- Explain the result\n```"


def answers(**picked):
    return {"answers": [{"type": "choice", "choice": v, "confidence": 0.9} for v in picked.values()], "usage": {}}, 0.1


class TurnWorkTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.ws = Path(folder.name)
        (self.ws / ".bridge").mkdir()
        attention._switch(self.ws).write_text('{"on": true}')
        for target in (patch.object(decide, "_key", return_value="k"), patch.object(decide, "_record")):
            target.start()
            self.addCleanup(target.stop)

    def begin(self, job="a", message="Make a page", **more):
        thread = turn_work.begin(self.ws, job, **{"chat": "x", "message": message, "by": "person", "may_ask": True, "now": T, **more})
        if thread:
            thread.join()

    def rows(self):
        db = sqlite3.connect(self.ws / ".bridge/attention.sqlite3")
        db.row_factory = sqlite3.Row
        try:
            return {r["job"]: dict(r) for r in db.execute("SELECT * FROM work")}
        finally:
            db.close()

    def test_nothing_is_kept_or_sent_while_the_record_is_off(self):
        attention._switch(self.ws).unlink()
        with patch.object(decide, "call") as call:
            self.begin()
        call.assert_not_called()
        self.assertFalse((self.ws / ".bridge/attention.sqlite3").exists())

    def test_a_new_chat_asks_only_for_the_kind(self):
        with patch.object(decide, "call", return_value=answers(kind="make")) as call:
            self.begin(by="auto", chance=1.0, depth="light", effort="medium")
        self.assertEqual([q["name"] for q in call.call_args.args[1]], ["kind"])
        row = self.rows()["a"]
        self.assertEqual((row["first"], row["role"], row["kind"], row["kind_p"]), (1, "new", "make", 0.9))
        self.assertEqual((row["chosen_by"], row["chance"], row["depth"], row["effort"]), ("auto", 1.0, "light", "medium"))

    def test_a_pressed_choice_goes_on_without_asking(self):
        with patch.object(decide, "call") as call:
            self.begin(message="Check the screen", history=lambda: [{"role": "user", "text": "Make a page"}, {"role": "assistant", "text": OFFER}])
        call.assert_not_called()
        self.assertEqual((self.rows()["a"]["role"], self.rows()["a"]["pressed"]), ("next", 1))

    def test_only_a_new_request_has_a_kind(self):
        with patch.object(decide, "call", return_value=answers(role="fix", kind="make")):
            self.begin(message="It is broken", history=lambda: [{"role": "assistant", "text": "Done"}])
        self.assertEqual((self.rows()["a"]["role"], self.rows()["a"]["kind"]), ("fix", None))

    def test_the_reply_is_the_one_before_this_message(self):
        history = [{"role": "assistant", "text": "first"}, {"role": "user", "text": "Next one please"}, {"role": "assistant", "text": "already answering"}]
        self.assertEqual(turn_work.reply_before(history, "Next one please"), ("first", False))
        self.assertEqual(turn_work.reply_before(history[:1], "Next one please"), ("first", False))
        self.assertEqual(turn_work.reply_before([], "x"), ("", False))

    def test_the_judge_is_told_when_the_assistant_was_cut_off(self):
        said, tool, asked = ({"role": r, "text": x} for r, x in (("assistant", "I start with the page."), ("tool", "ls"), ("user", "Go on")))
        todo = "【ToDo】\n- [x] Read\n- [>] Write"
        for i, (history, cut) in enumerate((([said], False), ([said, tool], True), ([said, tool, asked], True), ([tool, said, asked], False),
                             ([said, {"role": "user", "text": "Hello?"}, asked], True), ([said, {"role": "image", "text": "x"}], False),
                             ([{"role": "assistant", "text": todo}], True), ([{"role": "assistant", "text": f"{todo}\n{OFFER}"}], False))):
            with self.subTest(history=[r["role"] for r in history]):
                self.assertEqual(turn_work.reply_before(history, "Go on")[1], cut)
                with patch.object(decide, "call", return_value=answers(role="stopped", kind="make")) as call:
                    self.begin(job=str(i), message="Go on", history=lambda: history)
                self.assertEqual("was cut off" in call.call_args.args[0], cut)

    def test_little_text_is_sent_and_none_is_kept(self):
        with patch.object(decide, "call", return_value=answers(role="new", kind="think")) as call:
            self.begin(message="m" * 5000, history=lambda: [{"role": "assistant", "text": "r" * 5000}])
        sent = call.call_args.args[0]
        self.assertEqual((sent.count("m" * 800), sent.count("m" * 801), sent.count("r" * 301)), (1, 0, 0))
        self.assertNotIn("mmm", json.dumps(self.rows()["a"]))

    def test_without_permission_or_connection_the_choice_is_still_kept(self):
        with patch.object(decide, "call") as call:
            self.begin(may_ask=False)
        call.assert_not_called()
        with patch.object(decide, "call", side_effect=RuntimeError), patch("sys.stderr"):
            self.begin("b")
        self.assertEqual([(r["chosen_by"], r["role"]) for r in self.rows().values()], [("person", None)] * 2)

    def test_rejects_impossible_chances(self):
        for bad in ({"chance": 0}, {"chance": 1.5}, {"by": "someone"}):
            with self.subTest(bad), self.assertRaises(ValueError):
                self.begin(**bad)

    def test_clear_deletes_it(self):
        with patch.object(decide, "call", return_value=answers(kind="make")), patch("builtins.print"):
            self.begin()
            attention.cli(self.ws, ["clear", "--yes"])
        self.assertEqual(self.rows(), {})


if __name__ == "__main__":
    unittest.main()
