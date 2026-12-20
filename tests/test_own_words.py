"""Own words: the weekly review quotes what the person wrote, not what was added around it."""
import datetime as dt
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import own_words  # noqa: E402

DAY = dt.date(2026, 12, 16)
AT = dt.datetime(2026, 12, 16, 12, 0).astimezone().isoformat()
THOUGHT = "I kept polishing the page although it was already good enough to show."


def write(path, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(json.dumps(r, separators=(",", ":")) for r in rows), encoding="utf-8")


class OwnWords(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name)

    def collect(self):
        return own_words.collect(DAY, DAY, [self.home / "claude"], [self.home / "codex"])

    def claude(self, *rows):
        write(self.home / "claude/projects/app/a.jsonl", [{"type": "user", "timestamp": AT, **r} for r in rows])

    def test_claude_keeps_only_the_person(self):
        self.claude({"message": {"content": f"<system-reminder>rules</system-reminder>{THOUGHT}"}},
                    {"message": {"content": [{"type": "tool_result", "content": "a long result of a tool that is not the person"}]}},
                    {"message": {"content": "A note the app added to the conversation by itself."}, "isMeta": True},
                    {"message": {"content": "ok"}},
                    {"message": {"content": "Please start the work on this task.\n\n## Task DEV-1\n- status: doing"}},
                    {"message": {"content": "Good morning. Please run the morning check (/morning) for today."}},
                    {"message": {"content": "An old message from the day before, outside the period."}, "timestamp": "2026-12-10T03:00:00Z"})
        self.assertEqual([t for _, t in self.collect()], [THOUGHT])

    def test_codex_drops_the_preface_and_repeats(self):
        row = {"type": "event_msg", "timestamp": AT, "payload": {"type": "user_message", "message": "Instructions\n\n---\n\n" + THOUGHT}}
        write(self.home / "codex/sessions/2026/12/16/rollout-x.jsonl", [row, row])
        self.assertEqual([t for _, t in self.collect()], [THOUGHT])

    def test_busy_day_keeps_the_longer_messages(self):
        at = dt.datetime(2026, 12, 16, 9)
        rows = [(at + dt.timedelta(minutes=i), "x" * (30 + i)) for i in range(own_words.PER_DAY + 5)]
        text = own_words.digest(rows)
        self.assertEqual(text.count("\n- "), own_words.PER_DAY)
        self.assertNotIn("- 09:00 ", text)


if __name__ == "__main__":
    unittest.main()
