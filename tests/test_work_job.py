"""One piece of work handed to DayShirube Cloud, on the side of the PC (tools/work_job.py)."""
from contextlib import redirect_stdout
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import urllib.error

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cloud_link
import tasks
import work_job

PLAN = "# 計画\n\n- 店: 東店\n- 開始日: 1月20日\n"
JOB = {"goal": "g", "today": "t", "folders": "f", "may_edit": True, "may_create": True}
EDIT = {"id": "data/docs/plan.md", "before": "1月20日", "after": "1月18日"}


def call(name, **args):
    return {"type": "function_call", "name": name, "call_id": name, "arguments": json.dumps(args)}


def made(outcome="work", edits=(), draft="", message=""):
    return {"made": {"outcome": outcome, "edits": list(edits), "draft": draft, "message": message}}


def found(files=("data/memos/a.md",), edit=("data/docs/plan.md",), missing=""):
    return {"found": {"files": list(files), "edit": list(edit), "missing": missing}}


PASS = {"verdict": "pass", "problems": [], "note": ""}
REPAIR = {"verdict": "repair", "problems": [], "note": "- 日付が古い"}


class Base(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ws = Path(tmp.name).resolve()
        self.put("data/docs/plan.md", PLAN)
        self.put("data/memos/a.md", "開始日は1月18日に決定\n")
        self.put("data/chat_logs/x.md", "開始日の相談\n")
        self.put("data/secrets.private.yaml", "開始日: x\n")
        self.put("other/plan.md", "開始日\n")

    def put(self, name, text):
        f = self.ws / name
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(text, encoding="utf-8", newline="")
        return f


class Reading(Base):
    def test_only_the_named_places_can_be_seen(self):
        desk = work_job.Desk(self.ws)
        self.assertEqual(desk.places, ["data/docs", "data/memos"])
        self.assertEqual(desk.call("grep", '{"pattern": "開始日"}').splitlines(),
                         ["data/docs/plan.md:4:- 開始日: 1月20日", "data/memos/a.md:1:開始日は1月18日に決定"])
        for path in ("data/chat_logs/x.md", "data/secrets.private.yaml", "other/plan.md", "../x", "/etc/hosts", "data/docs/../chat_logs/x.md"):
            self.assertIn("ありません", desk.call("read", json.dumps({"path": path})), path)
            self.assertEqual(desk.call("grep", json.dumps({"pattern": "開始日", "path": path})), "ありません", path)
        self.assertEqual(desk.call("list", '{"path": "data"}'), "data/docs/\ndata/memos/")
        self.assertEqual(desk.call("list", '{"pattern": "*.md"}'), "data/docs/plan.md\ndata/memos/a.md")

    @unittest.skipIf(os.name == "nt", "links need a privilege on Windows")
    def test_a_link_out_of_the_places_is_not_followed(self):
        (self.ws / "data/docs/link.md").symlink_to(self.ws / "data/chat_logs/x.md")
        (self.ws / "data/docs/folder").symlink_to(self.ws / "other")
        desk = work_job.Desk(self.ws)
        self.assertEqual(desk.call("list", '{"path": "data/docs"}'), "data/docs/plan.md")
        self.assertIn("ありません", desk.call("read", '{"path": "data/docs/link.md"}'))
        self.assertEqual(desk.take(["data/docs/link.md", "data/docs/folder/plan.md"], [])[2], ["data/docs/link.md", "data/docs/folder/plan.md"])

    def test_mistakes_become_answers(self):
        desk = work_job.Desk(self.ws)
        for name, args in (("write", "{}"), ("read", "{}"), ("read", "x"), ("grep", '{"pattern": "("}'), ("read", '{"path": "data/docs"}'),
                           ("read", '{"path": "data/docs/plan.md", "mode": "w"}')):
            self.assertIsInstance(desk.call(name, args), str, (name, args))
        self.put("data/docs/long.md", "\n".join("あ" * 100 for _ in range(1000)))
        self.assertIn("範囲を絞って", desk.call("read", '{"path": "data/docs/long.md"}'))
        self.assertTrue(desk.call("read", '{"path": "data/docs/long.md", "limit": 3}').endswith("（あと 997 行）"))

    def test_secrets_are_masked_wherever_text_leaves_the_pc(self):
        secret = "sk-" + "proj-" + "A1b2C3d4" * 6
        self.put("data/memos/key.md", f"鍵: {secret}\n")
        desk = work_job.Desk(self.ws)
        docs, _, _ = desk.take(["data/memos/key.md"], [])
        for text in (desk.call("read", '{"path": "data/memos/key.md"}'), desk.call("grep", '{"pattern": "鍵"}'), docs[0]["text"],
                     desk.show({"copies": {}, "draft": secret})):
            self.assertNotIn(secret, text)
            self.assertIn(work_job.MASK, text)


LOG = "tasks:\n" + "".join(
    f"  - id: T-{n}\n    title: \"仕事{n}\"\n    status: doing\n    log:\n" + "".join(f"      - {{date: 2026-12-01, note: \"記録{n}-{d} {'あ' * 20}\"}}\n" for d in range(1, 41))
    for n in range(1, 9))


class LongDocuments(Base):
    """A task file grows to hundreds of thousands of characters. Only the lines that matter leave the PC."""
    def setUp(self):
        super().setUp()
        self.log = self.put("data/projects/p.yaml", LOG)
        self.desk = work_job.Desk(self.ws)
        self.line = next(i for i, x in enumerate(LOG.splitlines(), 1) if "記録3-5" in x)

    def test_named_lines_go_with_the_task_they_belong_to(self):
        docs, _, unusable = self.desk.take([f"data/projects/p.yaml:{self.line}"], [])
        text = docs[0]["text"]
        self.assertEqual((docs[0]["id"], unusable), ("data/projects/p.yaml", []))
        for x in ("id: T-3", "仕事3", "status: doing", "記録3-5", "行を省略"):
            self.assertIn(x, text)
        for x in ("記録3-4", "T-2", "T-4"):
            self.assertNotIn(x, text)

    def test_without_named_lines_what_the_search_saw_goes(self):
        self.desk.call("grep", json.dumps({"pattern": "記録6-2"}))
        text = self.desk.take(["data/projects/p.yaml"], [])[0][0]["text"]
        self.assertIn("記録6-2", text)
        self.assertNotIn("記録6-3", text)

    def test_a_long_document_nobody_looked_at_is_reported(self):
        self.assertEqual(self.desk.take(["data/projects/p.yaml"], []), ([], [], ["data/projects/p.yaml"]))

    def test_a_document_to_correct_goes_whole(self):
        self.put("data/docs/long.md", "行\n" * 4000)
        docs, editable, _ = self.desk.take(["data/docs/long.md:3-4"], ["data/docs/long.md"])
        self.assertEqual((len(docs[0]["text"]), editable), (8000, ["data/docs/long.md"]))

    def test_only_a_change_of_the_used_lines_counts(self):
        self.desk.take([f"data/projects/p.yaml:{self.line}"], [])
        self.log.write_text(LOG + "  - id: T-9\n", encoding="utf-8")
        self.assertEqual(self.desk.moved(), [])
        self.log.write_text(LOG.replace("記録3-5", "訂正3-5"), encoding="utf-8")
        self.assertEqual(self.desk.moved(), ["data/projects/p.yaml"])

    def test_a_match_far_into_a_line_is_shown(self):
        self.put("data/memos/b.md", "い" * 400 + "検索よけを外した" + "う" * 400)
        self.assertIn("検索よけを外した", self.desk.call("grep", json.dumps({"pattern": "検索よけ"})))

    def test_of_many_matches_the_latest_are_shown(self):
        self.put("data/projects/q.yaml", "".join(f"- {{date: 2026-{m:02}-{d:02}, note: 公開}}\n" for m in (12, 11) for d in range(1, 29)))
        out = self.desk.call("grep", json.dumps({"pattern": "公開", "path": "data/projects"}))
        self.assertIn("2026-12-28", out)
        self.assertNotIn("2026-11-", out)
        self.assertIn(f"ほかに {56 - work_job.MAX_LINES} 行", out)

    def test_too_much_to_hand_over_stops_before_it_is_sent(self):
        self.put("data/docs/plan.md", "行\n" * 31000)
        asked = []
        def ask(stage, given):
            asked.append(stage)
            return found(files=[])
        end = work_job.run(self.desk, JOB, ask)
        self.assertEqual((end["outcome"], asked), ("handback", ["find"]))
        self.assertIn("data/docs/plan.md", end["message"])


class Applying(Base):
    def setUp(self):
        super().setUp()
        self.desk = work_job.Desk(self.ws)
        self.desk.take([], ["data/docs/plan.md"])

    def refused(self, edits=(), draft="", may_create=True):
        with self.assertRaises(work_job.Refused):
            self.desk.apply({"edits": list(edits), "draft": draft}, ["data/docs/plan.md"], may_create)

    def test_an_edit_reaches_only_a_copy(self):
        result = self.desk.apply({"edits": [EDIT], "draft": ""}, ["data/docs/plan.md"], True)
        self.assertEqual(result["copies"], {"data/docs/plan.md": PLAN.replace("1月20日", "1月18日")})
        self.assertEqual((self.ws / "data/docs/plan.md").read_text(encoding="utf-8"), PLAN)
        self.assertIn("-- 開始日: 1月20日\n+- 開始日: 1月18日", self.desk.show(result))

    def test_edits_that_do_not_fit_are_refused(self):
        self.refused()
        self.refused([{**EDIT, "id": "data/memos/a.md"}])
        self.refused([{**EDIT, "before": "無い文"}])
        self.refused([{**EDIT, "before": "日"}])
        self.refused([{**EDIT, "before": ""}])
        self.refused([{**EDIT, "after": "1月20日"}])
        self.refused([{**EDIT, "after": work_job.MASK}])
        self.refused(draft="新しい文書", may_create=False)

    def test_other_line_ends_stay(self):
        self.put("data/docs/win.md", "a\r\nb\r\nc\r\n")
        self.desk.take([], ["data/docs/win.md"])
        result = self.desk.apply({"edits": [{"id": "data/docs/win.md", "before": "a\nb", "after": "a\nB"}], "draft": ""}, ["data/docs/win.md"], True)
        self.assertEqual(result["copies"]["data/docs/win.md"], "a\r\nB\r\nc\r\n")


class Running(Base):
    def go(self, *answers, job=JOB, before=None):
        self.asked, answers = [], list(answers)

        def ask(stage, given):
            self.asked.append((stage, json.loads(json.dumps(given))))
            if before:
                before(stage)
            answer = answers.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return answer
        end = work_job.run(work_job.Desk(self.ws), job, ask)
        self.assertEqual(answers, [])
        return end

    def test_a_job_from_search_to_a_checked_copy(self):
        end = self.go({"output": [{"type": "reasoning"}, call("grep", pattern="開始日")]}, found(), made(edits=[EDIT]), PASS)
        self.assertEqual((end["outcome"], end["sources"]), ("done", ["data/memos/a.md", "data/docs/plan.md"]))
        self.assertIn("1月18日", end["result"]["copies"]["data/docs/plan.md"])
        self.assertEqual([s for s, _ in self.asked], ["find", "find", "make", "check"])
        self.assertIn("data/memos/a.md:1:", self.asked[1][1][2]["output"])
        self.assertEqual(self.asked[2][1]["may_edit"], ["data/docs/plan.md"])

    def test_the_search_is_warned_before_it_is_cut_off(self):
        sent, spent = [], iter((100, work_job.WRAP_UP_MICROUSD))
        def ask(stage, given):
            sent.append(json.dumps(given, ensure_ascii=False))
            cost = next(spent, None)
            return found(files=[], edit=[], missing="無い") if cost is None else {"output": [call("list")], "turn": {"cost_microusd": cost}}
        work_job.run(work_job.Desk(self.ws), JOB, ask)
        self.assertEqual([work_job.WRAP_UP.strip() in x for x in sent], [False, False, True])

    def test_one_repair_and_no_more(self):
        end = self.go(found(), made(edits=[EDIT]), REPAIR, made(edits=[EDIT]), PASS)
        self.assertEqual(end["outcome"], "done")
        self.assertEqual((self.asked[3][1]["note"], self.asked[3][1]["previous"]["edits"]), ("- 日付が古い", [EDIT]))
        end = self.go(found(), made(edits=[EDIT]), REPAIR, made(edits=[EDIT]), REPAIR)
        self.assertEqual((end["outcome"], end["message"]), ("handback", "- 日付が古い"))
        wrong = made(edits=[{**EDIT, "before": "無い文"}])
        end = self.go(found(), wrong, wrong)
        self.assertEqual((end["outcome"], end["result"]), ("handback", None))

    def test_stops_that_are_not_failures(self):
        self.assertEqual(self.go(found(), made("nothing", message="済み"))["outcome"], "nothing")
        self.assertEqual(self.go(found(), made(edits=[EDIT]), {**REPAIR, "verdict": "handback"})["outcome"], "handback")
        end = self.go(found(files=(), edit=(), missing="決定の記録"))
        self.assertEqual((end["outcome"], end["message"]), ("handback", "決定の記録"))
        self.assertEqual(self.go(found(files=["data/chat_logs/x.md"], edit=[]))["unusable"], ["data/chat_logs/x.md"])

    def test_nothing_may_be_edited_when_only_a_new_document_was_asked_for(self):
        self.go(found(), made(draft="文書"), PASS, job={**JOB, "may_edit": False})
        self.assertEqual(self.asked[1][1]["may_edit"], [])

    def test_a_source_that_changed_meanwhile_withdraws_the_result(self):
        end = self.go(found(), made(edits=[EDIT]), PASS, before=lambda stage: stage == "check" and self.put("data/memos/a.md", "撤回\n"))
        self.assertEqual((end["outcome"], end["result"]), ("changed", None))
        self.assertIn("data/memos/a.md", end["message"])


class Command(Base):
    def setUp(self):
        super().setUp()
        self.answers = []
        for p in (patch.object(tasks, "ROOT", self.ws), patch.object(cloud_link, "load", return_value={"url": "https://gateway.example", "token": "k"}),
                  patch.object(cloud_link, "_post", side_effect=self.post), patch.object(work_job.time, "sleep")):
            p.start()
            self.addCleanup(p.stop)

    def post(self, url, body, **kwargs):
        self.sent = body
        answer = self.answers.pop(0)
        if isinstance(answer, tuple):
            raise urllib.error.HTTPError(url, answer[0], "", {}, io.BytesIO(json.dumps({"error": answer[1]}).encode()))
        return {**answer, "turn": {"steps": 4, "cost_microusd": 11000}}

    def run_cmd(self, *args, answers=()):
        self.answers[:] = answers
        with redirect_stdout(io.StringIO()) as out:
            code = tasks.work_job_cmd(list(args))
        return code, out.getvalue()

    def test_the_result_is_kept_beside_the_originals(self):
        code, out = self.run_cmd("開始日を直した見本を作って", answers=[(502, "ai_unavailable"), found(), made(edits=[EDIT], draft="連絡文"), PASS])
        self.assertEqual(code, 0, out)
        self.assertEqual((self.sent["operation"], self.sent["stage"]), ("work_step", "check"))
        for text in ("検査に合格", "+- 開始日: 1月18日", "連絡文", "data/memos/a.md", "0.0110", "元の資料は変えていません"):
            self.assertIn(text, out)
        self.assertEqual((self.ws / "data/docs/plan.md").read_text(encoding="utf-8"), PLAN)
        record = work_job.records(self.ws)[0]
        copy = work_job.home(self.ws) / record["id"] / "copies/data/docs/plan.md"
        self.assertIn("1月18日", copy.read_text(encoding="utf-8"))
        self.assertIn(record["id"], self.run_cmd("list")[1])
        self.assertEqual(self.run_cmd("show", record["id"])[0], 0)
        self.assertEqual(self.run_cmd("show", "../x")[0], 1)

    def test_an_unchecked_copy_is_never_called_finished(self):
        code, out = self.run_cmd("直して", answers=[found(), made(edits=[EDIT]), {**REPAIR, "verdict": "handback"}])
        self.assertIn("検査に合格していません", out)
        self.assertNotIn("できました", out)

    def test_refusals_are_told_in_words(self):
        for answer, text, code in (((429, "job_too_long"), "1件で使える量", 0), ((400, "invalid_operation"), "まだ使えません", 1),
                                   ((403, "paid_plan_required"), "有料プラン", 1), ((429, "paid_allowance_exceeded"), "利用枠", 1)):
            got, out = self.run_cmd("直して", answers=[answer])
            self.assertIn(text, out)
            self.assertEqual(got, code, answer)

    def test_bad_requests_send_nothing(self):
        for args in ((), ("a", "b"), ("a", "--copy-only", "--new-only"), ("a", "--x"), (" ",), ("あ" * 2001,), ("鍵は sk-" + "proj-" + "A1b2C3d4" * 6,)):
            self.assertEqual(self.run_cmd(*args)[0], 1, args)


if __name__ == "__main__":
    unittest.main()
