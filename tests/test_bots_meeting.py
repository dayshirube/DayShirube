"""AI bot のまとめ役: 2体分そろわない日は AI を呼ばない。返事の案の番号を検査し、朝のまとめに結論と選んだ案だけを出す。"""
import datetime as dt
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import bot_meeting
import bots

TODAY = dt.date.today().isoformat()
CHAIR = "name: まとめ役\nicon: 🪑\nkind: chair\nenabled: true\nwhen:\n  - at: \"08:55\"\nrole: |\n  期限を優先\n"


def bot_def(name):
    return f"name: {name}\nicon: 🤖\nenabled: true\nrole: |\n  見る\n"


def run(rid, bot, *titles, summary="結論", at=None):
    return {"id": rid, "bot": bot, "name": bot, "icon": "🤖", "trigger": "時刻 08:30", "at": at or f"{TODAY}T08:30:00", "state": "done",
            "summary": summary, "proposals": [{"title": t, "why": "", "state": "pending", "draft": "文面"} for t in titles]}


ANSWER = """考えました。
```json
{"headline": "今日は PROJ-1 を優先", "pick": ["w1:0", "nope:3", "w1:0"], "drop": [{"ref": "t1:0", "why": "時間がぶつかる"}],
 "conflicts": [{"topic": "朝の30分", "sides": [{"bot": "teacher", "says": "復習"}, {"bot": "watcher", "says": "見積"}], "decision": "見積を先に", "why": "期限が近い"}]}
```"""


class Meeting(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        ws = Path(self.tmp.name)
        d = ws / "data" / "bots"
        d.mkdir(parents=True)
        (d / "chair.yaml").write_text(CHAIR, encoding="utf-8")
        (d / "watcher.yaml").write_text(bot_def("見張り役"), encoding="utf-8")
        (d / "teacher.yaml").write_text(bot_def("教師"), encoding="utf-8")
        self.b = bots.Bots(ws, claude="/bin/false")

    def tearDown(self):
        self.tmp.cleanup()

    def items(self):
        return bot_meeting.inputs(self.b.inbox(), {x["id"]: x for x in self.b.list()}, dt.date.today())

    def test_skip_without_two_bots(self):
        self.b._save_inbox([run("w1", "watcher", "PROJ-1 の見積")])
        r = self.b.start("chair", trigger="時刻 08:55")
        self.assertEqual(r["state"], "skipped")
        self.assertEqual(self.b.meetings.get(dt.date.today())["state"], "none")
        self.assertEqual(len(self.b.inbox()), 1)                      # 会議の回は受信箱に足さない
        self.assertEqual(self.b._state(dt.date.today())["count"], {})  # 回数にも数えない

    def test_inputs_skip_reacted_and_unchanged(self):
        r2 = run("t1", "teacher", summary="変わりなし")
        self.b._save_inbox([run("w0", "watcher", "古い", at="2020-01-01T08:30:00"), run("w1", "watcher", "PROJ-1 の見積"), r2])
        self.assertEqual([x["bot"] for x in self.items()], ["watcher"])

    def test_parse_checks_refs(self):
        self.b._save_inbox([run("w1", "watcher", "PROJ-1 の見積"), run("t1", "teacher", "Azure を復習")])
        m = bot_meeting.parse(ANSWER, self.items())
        self.assertEqual(m["pick"], ["w1:0"])
        self.assertEqual(m["drop"], [{"ref": "t1:0", "why": "時間がぶつかる"}])
        self.assertEqual([s["name"] for s in m["conflicts"][0]["sides"]], ["教師", "見張り役"])
        self.assertIn("見積を先に", bot_meeting.summary_md(m))
        with self.assertRaises(ValueError):
            bot_meeting.parse("JSON なし", self.items())

    def test_run_saves_meeting_and_brief_uses_it(self):
        self.b._save_inbox([run("w1", "watcher", "PROJ-1 の見積", "PROJ-2 の記録"), run("t1", "teacher", "Azure を復習")])
        fake = Path(self.tmp.name) / "claude"
        out = Path(self.tmp.name) / "answer.json"   # 偽の claude: 決まった返事を出す
        out.write_text(json.dumps({"result": ANSWER, "session_id": "s"}), encoding="utf-8")
        fake.write_text(f"#!/bin/sh\ncat '{out}'\n")
        fake.chmod(0o755)
        self.b.claude = str(fake)
        r = self.b.start("chair", trigger="手動", wait=True)
        self.assertEqual(r["state"], "done")
        self.assertIn("今日は PROJ-1 を優先", r["summary"])
        items = self.b.brief()
        self.assertEqual(items[0]["kind"], "meeting")
        self.assertEqual(items[0]["title"], "今日は PROJ-1 を優先")
        self.assertEqual([x["title"] for x in items[1:]], ["PROJ-1 の見積"])   # 選ばれた案だけ。落とした案・選ばれなかった案は出さない
        self.assertIn("分かれた点 朝の30分", bots.text_brief(items))
        # 会議のあとに出た案は足す
        self.b._save_inbox([*self.b.inbox(), run("w2", "watcher", "PROJ-3 の催促", at=f"{TODAY}T23:59:00")])
        self.assertIn("PROJ-3 の催促", [x["title"] for x in self.b.brief()])

    def test_chair_waits_for_other_bots(self):
        (Path(self.tmp.name) / "data" / "bots" / "watcher.yaml").write_text(
            "name: 見張り役\nicon: 🔭\nenabled: true\nwhen:\n  - at: \"08:45\"\nrole: |\n  見る\n", encoding="utf-8")
        started = []
        self.b.start = lambda bid, trigger="": started.append(bid) or {}
        self.b.tick(dt.datetime(2026, 12, 9, 9, 0))   # 水曜   # 08:45 と 08:55 のどちらも時刻が来ている
        self.assertEqual(started, ["watcher"])

    def test_chair_never_silent(self):
        self.assertEqual(self.b.silent(self.b.get("chair"), [run(f"c{i}", "chair", summary="x") for i in range(9)]), 0)


if __name__ == "__main__":
    unittest.main()
