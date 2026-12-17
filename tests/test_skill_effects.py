"""Only explicit feedback confirms use. Exercise the actual history and picker boundaries."""
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import ai_history
import skill_effects as fx
import skill_pick


class EffectsTest(unittest.TestCase):
    def setUp(self):
        self.ws = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(patch.object(Path, "home", return_value=self.ws))
        self.doc = self.ws / ".claude/skills/example/SKILL.md"
        self.doc.parent.mkdir(parents=True)
        self.doc.write_text("---\nname: example\ndescription: sample\n---\nSecret text")

    def make(self, message="private prompt", selected=("example",), launch=True):
        r = fx.Request(self.ws, self.ws, "claude", message)
        r.selection.update(state="selected" if selected else "none", names=selected)
        r.picked()
        if launch:
            r.bind({}, ai_history.Turn(self.ws, {}, {}, r.id, "claude", message, None, None))
        else:
            r.save()
        return r

    def test_complete_conflict_and_source(self):
        r = self.make()
        def latest():
            return fx.report(self.ws)["rows"][0]["recent"][0]
        self.assertEqual(latest()["outcome"], "running")
        self.assertFalse(r.finish(completed=False))
        self.assertEqual(latest()["outcome"], "failed")
        r = fx.Request(self.ws, self.ws, "claude", "/example message")
        r.bind({}, ai_history.Turn(self.ws, {}, {}, r.id, "claude", "/example message", "sid", "thread"))
        key = r.finish()[0]["key"]
        version = latest()["version"]
        self.assertEqual(latest()["outcome"], "complete")
        self.doc.write_text(self.doc.read_text() + " different")
        self.assertEqual(fx.rate(self.ws,r.id,key,"rework","intent",revision=0)["revision"], 1)
        conflict = fx.rate(self.ws,r.id,key,"unused",revision=0)
        self.assertTrue(conflict["conflict"])
        self.assertEqual(conflict["reason"], "intent")
        self.assertEqual(latest()["version"], version)
        self.assertEqual(fx.rate(self.ws,r.id,key,"",revision=1)["revision"], 2)
        messages = [{"role":"user","text":"/example message"}, {"role":"ai","text":"reply"},
                    {"role":"user","text":"next"}, {"role":"ai","text":"unrelated"}]
        def parts(thread):
            self.assertEqual(thread, "thread")
            return [({"native":"sid"}, "", messages)]
        self.assertFalse(fx.source(self.ws, r.id, "wrong", parts))
        self.assertEqual(fx.source(self.ws,r.id,key,parts)["text"], "/example message")
        self.assertEqual(fx.source(self.ws,r.id,key,parts)["reply"], "reply")
        messages *= 2
        self.assertIsNone(fx.source(self.ws,r.id,key,parts)["text"])
        fx.configure(self.ws, False)
        self.assertFalse(fx.source(self.ws,r.id,key,parts))

    def test_multiple_and_handoff(self):
        r = self.make(selected=("example", "example", "another"))
        r.tool({"k":"tool", "name":"Read", "text":str(self.doc)})
        r.bind({}, ai_history.Turn(self.ws, {}, {}, r.id, "codex", "handoff", None, None))
        r.finish()
        data = fx.report(self.ws)
        self.assertEqual(data["totals"], {"selected":1})
        self.assertEqual(len(data["rows"]), 2)
        row = data["rows"][0]
        self.assertEqual((row["auto"]["used"],row["auto"]["unknown"],row["auto"]["refs"]),(0,1,1))
        self.assertEqual(fx.report(self.ws, area="missing")["rows"], [])
        self.make("second",launch=False)
        self.assertEqual(fx.report(self.ws)["totals"]["failedDelivery"], 1)

    def test_same_name_separate_folders_and_version_changes(self):
        with patch("time.time",return_value=time.time()):
            first = self.make()
            first.finish()
            folder = self.ws / "project"
            doc = folder / ".claude/skills/example/SKILL.md"
            doc.parent.mkdir(parents=True)
            doc.write_text("another version")
            other = fx.Request(self.ws,folder,"claude","test")
            other.selection.update(state="selected",names=["example"])
            other.picked()
            other.bind({},ai_history.Turn(self.ws,{}, {},other.id,"claude","test",None,None))
            doc.write_text("edited mid-turn")
            other.finish()
            self.assertTrue(next(iter(other.data["items"].values()))["changed"])
            data = fx.report(self.ws)
            self.assertEqual(len(data["rows"]),2)
            self.assertEqual(len({row["key"] for row in data["rows"]}),2)
            self.assertEqual(data["totals"],{"selected":2})
            self.assertEqual(len(fx.report(self.ws,area=other.data["area"])["rows"]),1)

    def test_edit_and_undo(self):
        r = self.make()
        key = r.finish()[0]["key"]
        for vote, used, rated, edits, eligible in (("helpful",1,1,0,1),("rework",1,1,1,1),
                                                    ("used",1,0,0,1),("unused",0,0,0,0),("",0,0,0,1)):
            fx.rate(self.ws,r.id,key,vote)
            c = fx.report(self.ws)["rows"][0]["auto"]
            self.assertEqual((c["used"],c["rated"],c["rework"],c["eligible"]),(used,rated,edits,eligible))
        for bad in ((r.id,"unknown","used"),("missing",key,"used"),(r.id,key,"arbitrary")):
            with self.assertRaises(ValueError):
                fx.rate(self.ws,*bad)

    def test_rework_reasons_are_optional_and_replaceable(self):
        request = self.make()
        key = request.finish()[0]["key"]
        def row():
            return fx.report(self.ws)["rows"][0]
        for reason in ("missing", "format", "", "accuracy"):
            fx.rate(self.ws, request.id, key, "rework", reason)
            self.assertEqual(row()["reasons"], {reason:1} if reason else {})
            self.assertEqual(row()["recent"][0]["reason"], reason or None)
            self.assertEqual(row()["total"]["rework"], 1)
        for vote, invalid in (("rework","free text"),("rework",["missing"]),("helpful","format")):
            with self.assertRaises(ValueError):
                fx.rate(self.ws, request.id, key, vote, invalid)
        self.assertEqual(row()["reasons"], {"accuracy":1})
        for rating in ("helpful", ""):
            fx.rate(self.ws, request.id, key, "rework", "intent")
            fx.rate(self.ws, request.id, key, rating)
            self.assertFalse(row()["reasons"])
            self.assertIsNone(row()["recent"][0]["reason"])

    def test_rank_by_delivered_count_not_recency_or_ratings(self):
        self.make().finish()
        self.make().finish()
        self.make(selected=("another",)).finish()
        self.make(selected=("another",), launch=False)
        rows = fx.report(self.ws)["rows"]
        self.assertEqual([r["name"] for r in rows], ["example","another"])

    def test_opt_out_and_expiration(self):
        r = self.make("記録しないで")
        self.assertFalse(r.active)
        self.assertFalse(fx.Request(self.ws,self.ws,"claude","test",False).active)
        self.assertFalse(fx.report(self.ws)["rows"])
        r = self.make("/example test")
        row = fx.report(self.ws)["rows"][0]
        self.assertEqual(row["auto"]["total"],0)
        self.assertEqual(row["sources"],{"explicit":1})
        with ai_history._db(self.ws) as db:
            content = db.execute("SELECT body FROM effect_requests").fetchone()[0]
            for token in ("Secret text",str(self.ws),"/example test"):
                self.assertNotIn(token,content)
        fx.configure(self.ws,False)
        self.assertFalse(self.make().active)
        with self.assertRaises(ValueError):
            fx.rate(self.ws,r.id,row["key"],"used")
        fx.configure(self.ws,True)
        with patch("time.time",return_value=time.time()+ai_history.RETENTION+1):
            ai_history.purge(self.ws)
            self.assertFalse(fx.report(self.ws)["rows"])
            with self.assertRaises(ValueError):
                fx.rate(self.ws,r.id,row["key"],"used")

    def test_picker_outcomes(self):
        for state, on, message in (("off",False,"check"),("skip",True,"OK"),("failed",True,"check this"),
                                   ("none", True,"記録しないで、確認して")):
            measured = {}
            with patch.object(skill_pick, "pick", side_effect=OSError if state=="failed" else None,
                              return_value={"skills":[]}):
                skill_pick.for_chat(self.ws, {"preferences":{"skill_pick":on}}, self.ws,
                                    message, "claude", measurement=measured)
            self.assertEqual(measured["state"],state)
        self.assertFalse((self.ws/".bridge/skill_picks.jsonl").exists())

    def test_version_boundaries(self):
        now = time.time()
        at = now - fx.WEEK
        change = dict(before="old",after="new",at=at,id="v",reverted=None)
        def compare(rows, time_now=now):
            return fx.compare(rows,change,[change],time_now,now-3*fx.WEEK)
        rows = [dict(at=at+offset,version=version,mixed=False,ref=False,rating="rework" if i<n else "helpful")
                for offset,version,n in ((-1,"old",6),(0,"new",3)) for i in range(12)]
        self.assertEqual(compare(rows)["delta"],-25)
        self.assertEqual(compare(rows,now-1)["state"],"pending")
        self.assertEqual(compare(rows[:20])["state"],"few")
        self.assertEqual(compare(rows,now+ai_history.RETENTION)["state"],"missing")
        rows[0].update(mixed=True)
        self.assertEqual(compare(rows)["excluded"],1)
        rows[1].update(version="external")
        self.assertEqual(compare(rows)["state"],"version")
        change["reverted"] = at+5
        self.assertEqual(compare(rows)["state"],"edited")


    def test_trend_retention_and_final_rating(self):
        now = time.time()
        day = 86400
        with patch("time.time", return_value=now - 40*day):
            r = self.make()
            key = r.finish()[0]["key"]
            fx.rate(self.ws, r.id, key, "rework", "intent")
            fx.rate(self.ws, r.id, key, "helpful")
            undone = self.make()
            undone.finish()
            fx.rate(self.ws, undone.id, key, "rework")
            fx.rate(self.ws, undone.id, key, "")
            self.make(launch=False)
        with patch("time.time", return_value=now - 80*day):
            previous = self.make()
            previous.finish()
            fx.rate(self.ws, previous.id, key, "rework", "format")
        fx.configure(self.ws, False)
        initial = fx.report(self.ws)
        self.assertEqual(initial["rows"], [])
        self.assertEqual(initial["trends"][0]["buckets"], [
            dict(total=0, rated=0, rework=0), dict(total=2, rated=1, rework=0),
            dict(total=1, rated=1, rework=1)])
        for _ in range(2):
            ai_history.purge(self.ws)
            self.assertEqual(fx.report(self.ws)["trends"], initial["trends"])
        self.assertFalse(fx.report(self.ws, agent="codex")["trends"])
        self.assertFalse(fx.report(self.ws, area="other")["trends"])
        with ai_history._db(self.ws) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM effect_requests").fetchone()[0], 0)
            rows = db.execute("SELECT * FROM effect_daily").fetchall()
            self.assertEqual(len(rows), 2)
            for private in (r.id, undone.id, previous.id, str(self.ws), "format", "intent", "Secret text",
                            "private prompt", next(iter(r.data["items"].values()))["version"]):
                self.assertNotIn(private, str(rows))
        with patch("time.time", return_value=now + 50*day):
            self.assertFalse(fx.report(self.ws)["trends"])
            ai_history.purge(self.ws)
            with ai_history._db(self.ws) as db:
                self.assertFalse(db.execute("SELECT * FROM effect_daily").fetchall())

    def test_archive_preserves_a_split_day(self):
        from datetime import datetime, timedelta
        now = datetime.now().replace(hour=12, minute=0, second=0, microsecond=0)
        for hour in (11, 13):
            at = (now - timedelta(days=30)).replace(hour=hour)
            with patch("time.time", return_value=at.timestamp()):
                self.make().finish()
        for offset, remaining in ((0, 1), (2, 0)):
            with patch("time.time", return_value=(now + timedelta(hours=offset)).timestamp()):
                ai_history.purge(self.ws)
                report = fx.report(self.ws)
                self.assertEqual(len(report["rows"]), remaining)
                self.assertEqual(report["trends"][0]["buckets"][1]["total"], 2)

    def test_priority_only_if_both_sides_are_reachable(self):
        now = time.time()
        at = now - fx.WEEK
        change = dict(before="old", after="new", at=at, id="v", reverted=None)
        def compare(rows):
            return fx.compare(rows, change, [change], now, at-fx.WEEK)
        before = dict(at=at-1, mixed=False, ref=False, version="old", rating="helpful",
                      outcome="complete", key="skill", rid="a")
        after = dict(before, at=at, version="new", rid="b")
        waiting = dict(before, rating=None)
        rows = [before]*9 + [after]*10 + [dict(after, rating=None)]
        for entry in (dict(waiting, rating="used"), dict(waiting, mixed=True),
                      dict(waiting, outcome="failed"), dict(waiting, changed=True)):
            self.assertNotIn("needed", compare(rows+[entry]))
        result = compare(rows+[waiting])
        self.assertEqual(result["needed"], 1)
        self.assertEqual(result["_priority"], [("a","skill")])
        self.assertNotIn("delta", result)
        both = compare(rows[1:-2] + [waiting, dict(waiting, rid="z"), dict(after, rating=None)])
        self.assertEqual(both["needed"], 3)
        # 23 eligible with 10 rated requires 2 more ratings to reach half.
        self.assertEqual(compare(rows+[before]+[waiting]*13)["needed"], 2)
        self.assertNotIn("needed", compare(rows+[waiting, dict(waiting, version="other")]))

    def test_extend_only_complete_comparable_periods(self):
        now = time.time()
        at = now - 2 * fx.WEEK
        start = at - 2 * fx.WEEK
        change = dict(before="old", after="new", at=at, id="v", reverted=None)
        def compare(items, current=now, since=start, gaps=()):
            return fx.compare(items, change, [change], current, since, gaps)
        rows = [dict(at=at+offset, version=version, mixed=False, ref=False,
                     rating="rework" if i < n else "helpful")
                for offset,version,n in ((-2*fx.WEEK,"old",3),(-1,"old",3),(0,"new",1),(fx.WEEK,"new",2))
                for i in range(6)]
        self.assertEqual(compare(rows)["days"], 14)
        self.assertEqual(compare(rows)["delta"], -25)
        self.assertEqual(compare(rows*2)["days"], 7)
        for result in (compare(rows, current=now-1), compare(rows, since=start+1),
                       compare(rows, gaps=[(start,start+1)]), compare(rows, current=now+3*86400)):
            self.assertEqual((result["days"], result["state"]), (7,"few"))
            self.assertNotIn("delta", result)
        sparse = compare(rows[::2])
        self.assertEqual((sparse["days"],sparse["state"]), (14,"few"))
        self.assertNotIn("delta",sparse)
        self.assertEqual(compare(rows + [dict(rows[0], rating=None)]*13)["state"], "few")
        self.assertEqual(compare(rows + [dict(rows[0], mixed=True)])["excluded"], 1)
        self.assertEqual(compare(rows + [dict(rows[0], version="other")])["days"], 7)
        change["reverted"] = now-1
        self.assertEqual(compare(rows)["days"], 7)
