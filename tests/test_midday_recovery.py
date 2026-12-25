"""Regression cases for the hand-off between midday, the next draft and health."""
from unittest.mock import patch
import unittest
from test_midday import tasks, midday, PLAN, NOON, THU, FRI, Workspace, profile, projects, task


EMPTY = PLAN.replace("A-", "B-")


class Recovery(unittest.TestCase):
    def test_total_minutes_not_block_cap_and_inherited_due(self):
        work = projects(task("A-1", due=str(THU)), task("A-2", parent="A-1", estimate_h=4),
                        task("A-3", parent="A-1", due=str(FRI)), task("A-4", due=str(THU), due_type="target"))
        with Workspace(profile(), work, {THU: EMPTY}):
            r = tasks.midday_build(now=NOON)
            self.assertEqual(r["placed"], {"A-2": 205})
            self.assertEqual([(v["left"], v["risk"]) for v in r["sent"]], [(35, "today")])
            self.assertTrue(all(midday.hm(b["end"]) - midday.hm(b["start"]) <= 120 for b in r["blocks"]))

    def test_carry_and_override(self):
        job = task("A-3", estimate_h=2)
        with Workspace(profile(), projects(job), {THU: PLAN}):
            now = NOON.replace(hour=17, minute=15)
            tasks.midday_apply(left={"A-3": 55}, now=now)
            def minutes():
                b = tasks.plan_draft_build(FRI, now)["blocks"]
                return midday.planned_minutes(b)["A-3"]
            self.assertEqual(minutes(), 55)
            job["estimate_h"] = .5
            self.assertEqual(minutes(), 30)

    def test_dependency_and_paused(self):
        work = projects(task("A-1", status="waiting"), task("A-2", depends_on=["A-1"], due=str(THU)))
        work += [dict(projects(task("A-3", due=str(THU)), pid="sleep")[0], status="paused")]
        with Workspace(profile(), work, {THU: PLAN}):
            r = tasks.midday_build(now=NOON)
            self.assertFalse(r["placed"])
            self.assertIn("A-2", r["blocked"])
            self.assertFalse(midday.planned_minutes(tasks.plan_draft_build(FRI, NOON)["blocks"]))

    def test_wait_keeps_morning_baseline(self):
        with Workspace(profile(), projects(task("A-3"), task("A-9", due=str(THU))), {THU: PLAN}) as ws:
            (ws.data / "p.yaml").write_text("a: 1\n")
            with patch.object(tasks, "PROJECTS", ws.data), patch.object(tasks, "_task_and_project", return_value=({"_file":"p.yaml"}, {})), patch.object(tasks, "set_status", return_value={}):
                tasks.midday_apply(waits={"A-3":"reply"}, now=NOON)
            self.assertEqual(tasks.plan_health(FRI, 1)["rows"][0]["planned"], ["A-3"])

    def test_preview_race_apply_undo(self):
        plan = {"date": str(THU), "action": "midday_preview", "start": "15:30", "end": "16:00",
                "until": "16:30", "items": [{"id": "A-3", "mode": "left", "minutes": 180}],
                "interrupts": ["45:meeting-change"]}
        with Workspace(profile(), projects(task("A-3", due=str(THU))), {THU: PLAN}) as ws:
            r = tasks.midday_screen(plan, NOON)
            self.assertEqual(ws.text(THU), PLAN)
            self.assertTrue(r["sent"])
            self.assertTrue(all(b["end"] <= "16:30" and (b["end"] <= "15:20" or b["start"] >= "16:10") for b in r["blocks"]))
            save = dict(plan, action="midday_apply", expected=r["expected"])
            with self.assertRaises(ValueError):
                tasks.midday_screen(dict(save, until="16:25"), NOON)
            saved = tasks.midday_screen(save, NOON)
            self.assertIn("15:30-16:00", ws.text(THU))
            with self.assertRaises(ValueError):
                tasks.midday_screen(save, NOON)
            tasks.undo(saved["undo"])
            self.assertEqual(ws.text(THU), PLAN)

    def test_block_invalid_reservation_and_unknown_task(self):
        with Workspace(profile(), projects(task("A-3"), task("A-9")), {THU: PLAN}):
            for fields in ({"start": "14:15", "end": "15:15"}, {"end": "16:00"},
                           {"items": [{"id": "A-9", "mode": "done"}]}):
                with self.assertRaises(ValueError):
                    tasks.midday_screen({"date": str(THU), **fields}, NOON)

    def test_repeat_keeps_reported_balance_instead_of_adding_past_slots(self):
        with Workspace(profile(), projects(task("A-1", estimate_h=4)), {THU: PLAN}):
            tasks.midday_apply(now=NOON, left={"A-1":55})
            r = tasks.midday_build(now=NOON)
            self.assertEqual(r["placed"]["A-1"], 55)
            self.assertEqual(r["sent"], [])
            self.assertEqual(r["choices"]["A-1"]["need"], 55)
            self.assertEqual(midday.planned_minutes(tasks.plan_draft_build(FRI, NOON)["blocks"])["A-1"], 55)

    def test_partial_transfer_uses_only_unscheduled_minutes(self):
        with Workspace(profile(), projects(task("A-4", estimate_h=4, due=str(THU))), {THU: PLAN}):
            r = tasks.midday_apply(now=NOON, left={"A-4": 240})
            self.assertEqual(r["sent"][0]["left"], 35)
            self.assertEqual(midday.planned_minutes(tasks.plan_draft_build(FRI, NOON)["blocks"])["A-4"], 35)
            self.assertEqual(tasks.midday_build(now=NOON)["sent"][0]["left"], 35)

    def test_real_status_save_and_multi_file_undo(self):
        import yaml
        w = projects(task("A-1"), task("A-2"), task("A-3"))
        with Workspace(profile(), w, {THU: PLAN}) as ws:
            p = ws.data / "work.yaml"
            original = "id: work\nprefix: A\nname: Work\ntasks:\n" + "".join(
                f"  - id: A-{i}\n    title: Example {i}\n    status: doing\n" for i in range(1, 4))
            p.write_text(original)
            def read():
                return [dict(yaml.safe_load(p.read_text()), _file=p.name)]
            with patch.object(tasks, "PROJECTS", ws.data), patch.object(tasks, "load_projects", side_effect=read):
                req = {"date":str(THU), "action":"midday_preview", "items":[
                    {"id":"A-1", "mode":"done"}, {"id":"A-2", "mode":"wait", "who":"reviewer"}]}
                r = tasks.midday_screen(req, NOON)
                self.assertEqual(p.read_text(), original)
                saved = tasks.midday_screen(dict(req, action="midday_apply", expected=r["expected"]), NOON)
                a, b, c = read()[0]["tasks"]
                self.assertEqual((a["status"], b["status"], b["waiting_for"], c["status"]),
                                 ("done", "waiting", "reviewer", "doing"))
                tasks.undo(saved["undo"])
                self.assertEqual(p.read_text(), original)
                self.assertEqual(ws.text(THU), PLAN)
