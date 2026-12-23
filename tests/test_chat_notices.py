"""Why a reply failed stays in the conversation (tools/chat_notices.py)."""
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import chat_notices


class Notices(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.logs = Path(tmp.name)

    def test_each_notice_keeps_its_place(self):
        history = [{"role": "user", "text": "a"}, {"role": "tool", "name": "Bash"}]
        chat_notices.add(self.logs, "s", history, {"k": "done", "ok": False, "text": "first", "exit_code": 1, "session": "s"})
        history = chat_notices.merge(self.logs, "s", history)
        self.assertEqual(history[-1], {"role": "error", "event": {"text": "first", "exit_code": 1}})
        history += [{"role": "user", "text": "b"}]
        chat_notices.add(self.logs, "s", history, {"k": "done", "ok": False, "text": "second"})
        raw = [m for m in history if m["role"] != "error"] + [{"role": "user", "text": "c"}]
        merged = chat_notices.merge(self.logs, "s", raw)
        self.assertEqual([m.get("text") or (m.get("event") or {}).get("text") or m["role"] for m in merged],
                         ["a", "tool", "first", "b", "second", "c"])
        with_marks = chat_notices.merge(self.logs, "s", [raw[0], {"role": "compaction"}, *raw[1:]])
        self.assertEqual([m for m in with_marks if m["role"] != "compaction"], merged)

    def test_nothing_kept_and_broken_lines(self):
        history = [{"role": "user", "text": "a"}]
        self.assertEqual(chat_notices.merge(self.logs, "s", history), history)
        (self.logs / "notices").mkdir()
        (self.logs / "notices/s.jsonl").write_text('{"after": 1\n[]\n{"after": 1}\n')
        self.assertEqual(chat_notices.merge(self.logs, "s", history), history)


if __name__ == "__main__":
    unittest.main()
