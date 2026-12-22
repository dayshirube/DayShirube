"""Local reports provide decision support, never a publishing capability."""
import contextlib
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import pack_release_card as card
import release


class ReleaseCard(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        subprocess.run(["git", "init", "-q", str(self.root)], check=True)
        (self.root / "VERSION").write_text("2.0.0")
        self.pack = self.root / "packs/board"
        self.pack.mkdir(parents=True)
        self.manifest = self.pack / "pack.yaml"
        self.manifest.write_text("id: board\nname: Board\nversion: 2\n")
        self.path = self.root / "dist/pack-reports/example.json"
        self.path.parent.mkdir(parents=True)
        snap = card.check._snapshot(self.pack, ["pack.yaml"])
        self.entry = dict(pack="board", status="compared", version="2", previous_version="1",
                          built_match=True, sha256=snap["sha256"], errors=[], review=[])
        self.report = dict(channel="bundled", publishable=False, count=1, previous_app_version="1.0.0",
                           status="compared", built_app_version="2.0.0", built_match=True, errors=[], blocked=[],
                           changed=["board"], unchanged=[], removed=[], unknown=[], added=[],
                           packs={"board":self.entry}, delivery_trial=dict(passed=sorted(card.TRIALS), failed=[]))

    def save(self):
        self.path.write_text(json.dumps(self.report))
        return hashlib.sha256(self.path.read_bytes()).hexdigest()

    def test_local_reference_and_drift(self):
        digest = self.save()
        with patch.object(release, "APP", self.root), contextlib.redirect_stdout(io.StringIO()) as text:
            self.assertEqual(release.main(["pack-card",self.path.name]),0)
        opening, data, closing = text.getvalue().splitlines()
        self.assertEqual((opening,closing),("```packrelease","```"))
        self.assertEqual(json.loads(data),dict(report=self.path.name,sha256=digest))
        result = card.load(self.root,self.path.name,digest)
        self.assertTrue(result["current"])
        self.assertEqual(result["rows"][0]["name"],"Board")
        self.assertEqual(result["state"],"compared")
        self.assertNotIn("publishable",result)
        self.manifest.write_text(self.manifest.read_text()+"# later edit")
        self.assertFalse(card.load(self.root,self.path.name,digest)["current"])
        self.path.write_text(self.path.read_text()+" ")
        with self.assertRaises(ValueError):
            card.load(self.root,self.path.name,digest)

    def test_paths_digest_and_shape(self):
        digest = self.save()
        for name in ["../example.json",str(self.path),"a/b.json","x.json.txt"]:
            with self.assertRaises(ValueError):
                card.load(self.root,name,digest)
        for key in ["",digest[:16],"a"*64]:
            with self.assertRaises(ValueError):
                card.load(self.root,self.path.name,key)
        for fields in [dict(unchanged=["board"]),dict(count=2),dict(publishable=True),dict(channel="other")]:
            with self.assertRaises(ValueError):
                card._summary(dict(self.report, **fields))

    def test_symlink_is_not_a_report(self):
        digest = self.save()
        other = self.path.with_name("link.json")
        other.symlink_to(self.path)
        with self.assertRaises(ValueError):
            card.load(self.root,other.name,digest)

    def test_missing_failed_and_review_states(self):
        self.entry["review"] = ["内容の目視確認が必要です image.png","本体で動く server.py の処理を確認してください","other"]
        summary = card._summary(self.report)
        self.assertEqual(summary["state"], "review")
        self.assertEqual([summary[k] for k in ("visual","host","other","reviews")], [1,1,1,1])
        for key in ["built_match","delivery_trial","previous_app_version"]:
            reduced = self.report.copy()
            del reduced[key]
            self.assertEqual(card._summary(reduced)["state"], "incomplete")
        for overrides in [dict(built_match=False), dict(errors=["failed"]),dict(delivery_trial={"failed":["expiry"]})]:
            self.assertEqual(card._summary(dict(self.report, **overrides))["state"], "blocked")
        self.entry["errors"] = ["missing"]
        self.assertEqual(card._summary(self.report)["blocked"], 1)

    def test_unchanged_reviews_are_not_new_findings_but_blockers_remain(self):
        self.report.update(unchanged=["board"],changed=[])
        self.entry["review"] = ["old"]
        self.assertEqual(card._summary(self.report)["rows"], [])
        self.entry["errors"] = ["failed"]
        self.assertTrue(card._summary(self.report)["rows"][0]["blocked"])

    def test_accounting_rehearsal_is_required_when_present(self):
        self.entry.update(pack="bookkeeping",runtime_tests="not_run")
        self.report.update(changed=["bookkeeping"],packs={"bookkeeping":self.entry})
        self.assertEqual(card._summary(self.report)["state"],"incomplete")
        self.entry.update(runtime_tests="failed",rehearsal=dict(failed="restore"))
        self.assertEqual(card._summary(self.report)["state"],"blocked")

    def review(self, ref, *items, status=0):
        args = ["pack-review", ref["report"]]
        if items:
            path = self.root / "answers.json"
            path.write_text(json.dumps(dict(sha256=ref["sha256"], items=items)))
            args.extend(["--from", str(path)])
        else:
            args.extend(["--pack","board","--sha256",ref["sha256"]])
        with patch.object(release, "APP", self.root), contextlib.redirect_stdout(io.StringIO()) as text, \
                contextlib.redirect_stderr(io.StringIO()) as error:
            self.assertEqual(release.main(args), status, error.getvalue())
        if not status:
            return json.loads(text.getvalue().splitlines()[1] if items else text.getvalue())

    def test_partial_review_and_binding(self):
        self.entry.update(review=["pack.yaml:1 example", "内容の目視確認が必要です demo.png"])
        ref = dict(report=self.path.name, sha256=self.save())
        self.assertEqual([q["id"] for q in self.review(ref)["pending"]], ["board:1", "board:2"])
        first = dict(id="board:1", target="pack.yaml:1", verdict="explained", reason="This line declares the pack id.")
        second = dict(id="board:2", target="demo.png", verdict="decision", reason="Confirm distribution rights.")
        partial = self.review(ref, first)
        self.assertEqual(partial, self.review(ref, first))
        self.assertEqual(len(self.review(partial)["pending"]), 1)
        self.review(partial, first, status=1)
        final = self.review(partial, second)
        summary = card.load(self.root, final["report"], final["sha256"])
        self.assertEqual(summary["state"], "review")
        self.assertEqual(summary["ai"], dict(source=self.path.name, sha256=ref["sha256"],
                                            explained=1, decision=1, fix=0, pending=0))
        self.assertEqual(len(summary["rows"][0]["review"]), 2)
        self.assertEqual(card.load(self.root, partial["report"])["ai"]["pending"], 1)
        self.assertEqual(hashlib.sha256(self.path.read_bytes()).hexdigest(), ref["sha256"])
        self.manifest.write_text(self.manifest.read_text() + "# edited")
        self.assertFalse(card.load(self.root, final["report"])["current"])
        self.review(partial, second, status=1)
        self.path.write_text(self.path.read_text() + " ")
        with self.assertRaises(ValueError):
            card.load(self.root, final["report"])

    def test_reject_invalid_answers_and_human_only_clearance(self):
        self.entry.update(review=["AI への指示が変わりました", "本体で動く server.py の処理を確認してください",
                                  "内容の目視確認が必要です image.png", "定義の変更を確認してください permissions"],
                          changes=dict(added=["image.png"], modified=["server.py","rules.md"], removed=[]))
        ref = dict(report=self.path.name, sha256=self.save())
        item = dict(id="board:1", target="rules.md", verdict="decision", reason="Verify the new scope.")
        for change in [dict(id="board:0"), dict(target="../rules.md"), dict(reason=""), dict(reason="12345678\n"),
                       dict(verdict="approve"), dict(publishable=True), dict(reason="x"*401)]:
            self.review(ref, dict(item, **change), status=1)
        with patch.object(card.ai.secrets_vault, "find_raw", return_value=[{}]):
            self.review(ref, item, status=1)
        for q in self.review(ref)["pending"]:
            self.review(ref,dict(item,id=q["id"],target=q["target"],verdict="explained"),status=1)
        self.review(ref, item, item, status=1)
        self.review(dict(ref,sha256="0"*64), item, status=1)
        self.assertEqual(list(self.path.parent.iterdir()),[self.path])
        flagged = self.review(ref,dict(item,verdict="fix"))
        summary = card.load(self.root, flagged["report"])
        self.assertEqual((summary["state"], summary["ai"]["fix"]), ("blocked",1))
        self.assertEqual(summary["blocked"], 1)
        self.assertTrue(summary["rows"][0]["blocked"])
        self.assertEqual(summary["gate"], "review")
        self.assertNotIn("publishable",summary)
        path = self.path.parent / flagged["report"]
        path.write_text(path.read_text()+" ")
        with self.assertRaises(ValueError):
            card.load(self.root,path.name)

    def test_review_prioritizes_new_media_and_only_explains_unchanged_host(self):
        self.entry.update(review=[card.ai.VISUAL+"existing.png", card.ai.HOST, card.ai.VISUAL+"new.png"],
                          changes=dict(added=["new.png"], modified=[], removed=[]))
        ref = dict(report=self.path.name, sha256=self.save())
        host, added, old = self.review(ref)["pending"]
        self.assertIn("explained", host["allowed"])
        self.assertEqual((added["unchanged"], old["unchanged"]), (False, True))
        self.assertNotIn("explained", old["allowed"])
        self.entry.pop("changes")
        ref["sha256"] = self.save()
        self.assertNotIn("explained", self.review(ref)["pending"][0]["allowed"])

    def test_review_never_overrides_gate(self):
        ref = dict(report=self.path.name, sha256=self.save())
        self.review(ref,status=1)
        self.entry.update(review=["Note"])
        for change in [dict(errors=["check failed"]),dict(delivery_trial={}),dict(built_match=False)]:
            self.path.write_text(json.dumps(dict(self.report,**change)))
            ref["sha256"] = hashlib.sha256(self.path.read_bytes()).hexdigest()
            self.review(ref,status=1)
        with self.assertRaises(ValueError):
            card.parse(b'{"id":"a","id":"b"}')

    def auto(self, ref, *args, answers=None, status=0):
        argv = ["pack-review", ref["report"], "--auto", "--sha256", ref["sha256"], *args]
        if answers is not None:
            path = self.root / "results.json"
            path.write_text(json.dumps(dict(sha256=ref["sha256"], results=answers)))
            argv.extend(["--from", str(path)])
        with patch.object(release, "APP", self.root), contextlib.redirect_stdout(io.StringIO()) as text, \
                contextlib.redirect_stderr(io.StringIO()) as error:
            self.assertEqual(release.main(argv), status, error.getvalue())
        if not status:
            return json.loads(text.getvalue())

    def auto_fixture(self):
        for name in ("old.png", "new.png"):
            (self.pack / name).write_bytes(b"test media")
        self.entry.update(review=[card.ai.VISUAL+"old.png", card.ai.VISUAL+"new.png", "pack.yaml:1 example"],
                          sha256=card.check._snapshot(self.pack, ["pack.yaml","old.png","new.png"])["sha256"],
                          changes=dict(added=["new.png"], modified=["pack.yaml"], removed=[]))
        return dict(report=self.path.name, sha256=self.save())

    def test_auto_resume_and_scope(self):
        ref = self.auto_fixture()
        plan = self.auto(ref)
        self.assertEqual((plan["priority"], plan["remaining"], plan["unchanged_media"]), (2, 3, 1))
        self.assertEqual([q["files"] for q in plan["pending"]], [["packs/board/pack.yaml"], ["packs/board/new.png"]])
        choice = dict(verdict="decision", reason="Confirm distribution rights.")
        self.auto(ref, answers={"board:1":choice}, status=1)
        self.auto(ref, answers={"board:2":dict(choice, verdict="explained")}, status=1)
        second = self.auto(ref, answers={"board:2":choice})
        self.assertEqual(self.auto(ref), second)
        self.assertEqual(second["reviewed_total"], 1)
        self.auto(ref, answers={"board:3":choice}, status=1)
        third = self.auto(second, "--pack", "board", answers={"board:3":choice})
        self.assertEqual((third["pending"], third["remaining"]), ([], 1))
        self.assertEqual(self.auto(ref)["report"], third["report"])
        old = self.auto(third, "--all-media")
        self.assertEqual(old["pending"][0]["id"], "board:1")
        shown = card.load(self.root, third["report"], third["sha256"])
        self.assertTrue(shown["rows"][0]["assessments"][0]["deferred"])
        self.assertEqual(shown["ai"]["pending"], 1)
        self.assertNotIn("_files", shown)
        final = self.auto(old, "--all-media", answers={"board:1":choice})
        self.assertEqual((final["remaining"], final["reviewed_total"]), (0, 3))
        self.assertEqual(card.load(self.root,final["report"])["state"], "review")
        self.manifest.write_text(self.manifest.read_text()+"# changed")
        self.auto(ref,status=1)

    def test_auto_stops_for_conflict_or_fix(self):
        ref = self.auto_fixture()
        result = self.auto(ref, answers={"board:3":dict(verdict="fix",reason="Correct this example.")})
        self.assertTrue(result["blocked"])
        self.assertEqual(self.auto(ref)["pending"], [])
        self.review(ref,dict(id="board:3",target="pack.yaml:1",verdict="decision",reason="A different review."))
        self.auto(ref,status=1)
        self.auto(result,status=1)

    def test_auto_does_not_guess_or_reuse_a_different_report(self):
        ref = self.auto_fixture()
        choice = dict(verdict="decision", reason="Confirm distribution rights.")
        saved = self.auto(ref, answers={"board:2":choice})
        self.review(ref,dict(id="board:3",target="pack.yaml:1",**choice))
        self.auto(ref,status=1)
        (self.path.parent / saved["report"]).write_text("{}")
        self.assertEqual(self.auto(ref)["reviewed_total"], 1)
        self.report["previous_app_version"] = "1.0.1"
        ref["sha256"] = self.save()
        self.assertEqual(self.auto(ref)["reviewed_total"], 0)
        self.entry["review"] = [card.ai.VISUAL+"../private.png"]
        ref["sha256"] = self.save()
        self.auto(ref,"--all-media",status=1)

    def test_auto_batches_and_rejects_unseen_targets(self):
        ref = self.auto_fixture()
        self.entry["review"] = ["pack.yaml:1 example"] * 16
        ref["sha256"] = self.save()
        self.assertEqual(len(self.auto(ref)["pending"]), 15)
        choice = dict(verdict="decision", reason="Confirm this setting.")
        self.auto(ref, answers={"board:16":choice},status=1)
        result = self.auto(ref, answers={"board:1":choice})
        self.assertEqual(result["pending"][-1]["id"],"board:16")

    def test_auto_resolves_instruction_changes_without_opening_removed_files(self):
        self.entry.update(review=["AI への指示が変わりました"],
                          changes=dict(added=[], modified=[], removed=["skills/old/SKILL.md"]))
        ref = dict(report=self.path.name, sha256=self.save())
        q = self.auto(ref)["pending"][0]
        self.assertEqual(q["files"], [])
        self.assertEqual(q["removed"], ["skills/old/SKILL.md"])
        self.entry["changes"]["removed"].append("skills/../../elsewhere")
        ref["sha256"] = self.save()
        self.auto(ref,status=1)
