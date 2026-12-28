"""Scheduled bot runs belong in the inbox until someone continues the conversation."""
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import bots
import tasks


class ScheduledBotChats(unittest.TestCase):
    def setUp(self):
        self.ws = Path(self.enterContext(TemporaryDirectory()))
        self.bot = bots.Bots(self.ws, claude="claude")
        self.rows = []
        for name, value in {"GEN": self.ws / ".bridge", "CHAT_SESSIONS": self.ws / "sessions.json",
                            "CHAT_JOBS": {}, "_chat_keep_days": lambda: 0, "under_home": lambda _: True,
                            "claude_sessions": lambda: self.rows}.items():
            self.enterContext(patch.object(tasks, name, value))

    def add(self, turns=1):
        sid = str(uuid.uuid4())
        self.rows.append(dict(id=sid, cwd=str(self.ws), first="Shared prompt", turns=turns, entry="sdk-cli"))
        return sid

    def listed(self):
        return {row["id"] for row in tasks.chat_all_sessions(self.rows)}

    def test_only_scheduled_ids_are_excluded_on_both_list_paths(self):
        scheduled, manual, delegated, ordinary = [self.add() for _ in range(4)]
        runs = [dict(session=scheduled, trigger="時刻 08:40", summary="Report", proposals=[{"title": "Review"}]),
                dict(session=manual, trigger="手動"), dict(session=delegated, trigger="時刻 08:40", delegated=True)]
        self.bot._save_inbox(runs)
        expected = {manual, delegated, ordinary}
        self.assertEqual(self.listed(), expected)
        self.assertEqual({row["id"] for row in tasks.chat_all_sessions()}, expected)
        self.assertEqual(self.bot.inbox(), runs)
        self.assertEqual(len(self.rows), 4)

    def test_keep_replies_live_chats_and_handoffs(self):
        resumed, live, root, child = self.add(2), self.add(), self.add(), str(uuid.uuid4())
        self.bot._save_inbox([dict(session=s, trigger="時刻 08:40") for s in (resumed, live, root)])
        tasks.CHAT_JOBS["reply"] = dict(session=live, native=live, done=False)
        tasks._chat_save_session_rows([
            dict(id=root, cwd=str(self.ws), segments=[dict(native=root, agent="claude"), dict(native=child, agent="codex")]),
            dict(id=child, thread=root, cwd=str(self.ws), agent="codex")])
        self.assertEqual(self.listed(), {resumed, live, root})
        self.assertEqual(next(x for x in tasks.chat_all_sessions() if x["id"] == root)["active_session"], child)

    def test_missing_or_broken_inbox_never_hides_ordinary_chats(self):
        sid = self.add()
        self.assertEqual(self.listed(), {sid})
        self.bot._save_inbox([dict(session=sid, trigger="時刻 08:40")])
        self.assertEqual(self.listed(), set())
        for invalid in ("{", "null", "[null, {}]"):
            (self.bot.gen / "inbox.json").write_text(invalid, encoding="utf-8")
            self.assertEqual(self.listed(), {sid})

    def test_running_session_identified_before_claude_finishes(self):
        self.bot.dir.mkdir(parents=True)
        (self.bot.dir / "watcher.yaml").write_text("name: Watcher\nrole: Watch\n", encoding="utf-8")
        observed = {}
        def respond(*args, **kwargs):
            run = self.bot.inbox()[0]
            observed.update(run)
            self.rows.append(dict(id=run.get("session"), cwd=str(self.ws), turns=1))
            observed["listed"] = self.listed()
            return json.dumps({"result": "Report", "session_id": run.get("session")}), ""
        with patch.object(self.bot, "_payg_guard"), patch.object(bots, "agent_env", return_value={}), \
                patch.object(bots.subprocess, "Popen") as launch:
            launch.return_value.communicate.side_effect = respond
            run = self.bot.start("watcher", trigger="時刻 08:40", wait=True)
        self.assertEqual(run["state"], "done", run.get("error"))
        self.assertEqual(observed["state"], "running")
        self.assertEqual(observed["listed"], set())
        argv = launch.call_args.args[0]
        self.assertEqual(argv[argv.index("--session-id") + 1], observed["session"])
        self.assertEqual(run["session"], observed["session"])
        self.assertEqual(self.listed(), set())
