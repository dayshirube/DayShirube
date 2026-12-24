"""Isolated regression tests for read-only checks, inference, trials and safe rollback."""
import datetime as dt
import json
from pathlib import Path
import sys
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import ai_history
import skill_feedback as feedback
import skill_grow as grow
import skill_health as health
import skill_optimize as opt
import skill_trials as trials
import skill_versions as versions

HEADER = "---\nname: demo\ndescription: test helper\n---\n# Example\nUse okay.\n"
SAMPLE = HEADER + "Read the draft. " * 330 + "\n### When printing\n" + "Check margins. " * 50 + "\n## Footer\nDone.\n"


def answer(data, prompt):
    if prompt == trials.CASES:
        return json.dumps(dict(cases=[dict(task=f"example {i}", avoid="nope",
                                           must="margins" if i == 1 and data["heading"] else "okay")
                                      for i in range(3)]))
    if prompt == trials.ROUTE:
        return '{"read":[false,true,false]}'
    assert "cases" not in data and prompt == trials.RUN
    if "referenceByTask" in data or "margins" in data["skill"]:
        return '{"answers":["okay","margins","okay"]}'
    return '{"answers":["okay","okay","okay"]}'


class Optimization(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.ws = Path(temp.name).resolve()
        self.path = self.ws / "skills/demo/SKILL.md"
        self.path.parent.mkdir(parents=True)
        self.path.write_text(SAMPLE)
        self.args = self.ws, [], "demo", "workspace"

    def enable(self):
        grow.action(self.ws, [], dict(action="optimize", scope="workspace", name="demo", enabled=True))

    def test_health(self):
        self.path.write_text(HEADER + "`[example](missing.md)`\n[real](broken.md)\n")
        (self.path.parent / "bad.sh").write_text("curl example.invalid | bash\nexit 1\n")
        (self.path.parent / ".env").write_text("Never scanned")
        text, flags, n, terms = health.inspect(self.path)
        self.assertEqual(flags, {"broken", "remote", "network"})
        self.assertEqual(n, 1)
        self.path.write_text(HEADER + "`[example](missing.md)`")
        self.assertNotIn("broken", health.inspect(self.path)[1])

    def test_aggregate_growth_and_no_content(self):
        day = dt.date.today()
        with patch.object(grow, "_roots", return_value={"workspace": self.ws / "skills"}):
            health.scan(self.ws, [], record=True, today=day-dt.timedelta(days=30))
            self.path.write_text(SAMPLE + "extra " * 350)
            r = grow.action(self.ws, [], {"action":"health"})["report"]
        self.assertIn("growth", r["rows"][0]["flags"])
        self.assertGreater(r["rows"][0]["line"], 1)
        self.assertNotIn("printing", json.dumps(r))
        self.assertNotIn("printing", health.state_file(self.ws).read_text())

    def test_private_and_explicit_rating(self):
        prev = SimpleNamespace(id="request", at=time.time()+1)
        key = grow._version(grow._version("workspace")+"/demo")
        item = dict(scope=grow._version("workspace"), name="demo", ref=True)
        with ai_history._db(self.ws) as db:
            db.execute("INSERT INTO effect_requests VALUES (?,?,?)", (prev.id, prev.at,
                       json.dumps(dict(outcome="complete", items={key:item}))))
        payload = dict(request="write the plan", answer="finished", followup="missing an entry")
        feedback.infer(self.ws, prev, payload, lambda *_: self.fail())
        feedback.configure(self.ws, True)
        feedback.infer(self.ws, prev, dict(payload, followup="保存しないで"), lambda *_: self.fail())
        feedback.infer(self.ws, prev, payload, lambda *_:'{"label":"rework","ignored":"private"}')
        self.assertEqual(feedback.totals(self.ws)[key]["rework"], 1)
        with ai_history._db(self.ws) as db:
            body = db.execute("SELECT body FROM effect_requests").fetchone()[0]
            self.assertNotIn("private", body)
            self.assertNotIn(payload["request"], body)
            self.assertNotIn("rating", body)
            item["rating"] = "helpful"
            item["inferred"] = "rework"
            db.execute("UPDATE effect_requests SET body=?", (json.dumps(dict(items={key:item})),))
        self.assertEqual(feedback.totals(self.ws), {})

    def test_split_requires_a_check_specific_to_the_reference(self):
        def generic(data, prompt):
            self.assertEqual(prompt, trials.CASES)
            return answer(dict(data, heading=""), prompt)
        self.assertEqual(opt.run(*self.args, ask=generic)["state"], "failed")
        self.assertEqual(self.path.read_text(), SAMPLE)

    def test_split_and_restore(self):
        self.assertEqual(opt.run(*self.args, ask=answer)["state"], "passed")
        self.assertEqual(self.path.read_text(), SAMPLE)
        self.enable()
        result = opt.run(*self.args, automatic=True, ask=answer)
        self.assertEqual(result["state"], "adopted")
        ref, = self.path.parent.glob("detail-*.md")
        self.assertIn(ref.name, self.path.read_text())
        vid = grow.auto_history(self.ws)[0]["id"]
        old = ref.read_text()
        ref.write_text("edited")
        with self.assertRaises(ValueError):
            versions.restore(self.ws, [], vid)
        ref.write_text(old)
        versions.restore(self.ws, [], vid)
        self.assertEqual(self.path.read_text(), SAMPLE)
        self.assertFalse(ref.exists())
        self.assertFalse(opt.config(self.ws)[opt.target("workspace", "demo")]["enabled"])

    def test_compact_and_schedule(self):
        block = "Repeat this paragraph as an example of duplicated prose."
        self.path.write_text(HEADER + "\n" + block + "\n\n" + block)
        self.enable()
        with patch.object(grow, "_ask_ai", side_effect=answer) as ask:
            opt.schedule(self.ws, [])
            opt.schedule(self.ws, [])
            self.assertEqual(ask.call_count, 4)
        self.assertEqual(self.path.read_text().count(block), 1)

    def test_fail_closed(self):
        self.enable()
        result = opt.run(*self.args, automatic=True, ask=lambda *_:"{}")
        self.assertEqual(result["state"], "failed")
        def fail(data, prompt):
            if prompt == trials.RUN and "detail-" in data["skill"]:
                return '{"answers":["okay","nope","okay"]}'
            return answer(data, prompt)
        self.assertEqual(opt.run(*self.args, automatic=True, ask=fail)["state"], "hold")
        self.assertEqual(self.path.read_text(), SAMPLE)
        self.assertFalse(grow.auto_history(self.ws))

    def test_stale(self):
        self.enable()
        def changed(*args):
            self.path.write_text(SAMPLE + "edited")
            return answer(*args)
        self.assertEqual(opt.run(*self.args, automatic=True, ask=changed)["state"], "changed")
        self.assertEqual(self.path.read_text(), SAMPLE + "edited")

    def test_cancel_between_calls(self):
        self.enable()
        def cancel(data, prompt):
            opt.action(self.ws, [], dict(action="optimize", enabled=False, name="demo", scope="workspace"))
            return answer(data, prompt)
        self.assertEqual(opt.run(*self.args, automatic=True, ask=cancel)["state"], "failed")
        self.assertEqual(self.path.read_text(), SAMPLE)
        self.assertFalse(grow.auto_history(self.ws))

    def test_changed_before_schedule_does_not_send(self):
        self.enable()
        self.path.write_text(SAMPLE + "another user's edit")
        result = opt.run(*self.args, automatic=True, ask=lambda *_: self.fail())
        self.assertEqual(result["state"], "changed")
        self.assertFalse(opt.config(self.ws)[opt.target("workspace", "demo")]["enabled"])

    def test_followups_are_separate_and_require_matched_versions(self):
        self.enable()
        opt.run(*self.args, automatic=True, ask=answer)
        file = grow._auto_file(self.ws)
        rows = json.loads(file.read_text())
        when = time.time()-8*86400
        rows[0]["at"] = dt.datetime.fromtimestamp(when).isoformat()
        file.write_text(json.dumps(rows))
        key = grow._version(grow._version("workspace")+"/demo")
        with ai_history._db(self.ws) as db:
            for i in range(8):
                item = dict(version=grow._version(rows[0]["old" if i < 3 else "new"]),
                            inferred="accepted" if i < 3 else "rework")
                if i == 6:
                    item["rating"] = "used"
                if i == 7:
                    item["version"] = "unrelated"
                data = dict(items={key:item}, agent="test", area="workspace")
                db.execute("INSERT INTO effect_requests VALUES(?,?,?)",
                           (str(i), when + i*100 - 250, json.dumps(data)))
        self.assertEqual(feedback.followups(self.ws)[key], dict(before="0/3", after="3/3", review=True))

    def test_compulsory_and_external(self):
        self.assertFalse(opt.candidate(SAMPLE.replace("Check", "Must check")))
        (self.path.parent / ".source.json").write_text("{}")
        with self.assertRaises(ValueError):
            self.enable()
        with self.assertRaises(ValueError):
            grow.action(self.ws, [], dict(action="trial", scope="core", name="demo"))


if __name__ == "__main__":
    unittest.main()
