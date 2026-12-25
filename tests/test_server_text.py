"""Notifications and the rule-based draft in the display language (tools/server_text.py)."""
import datetime as dt
from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import decide
import plan_draft
import server_text
import tasks
import webpush

THU = dt.date(2026, 12, 10)
JA = re.compile(r"[ぁ-んァ-ヶ一-龥々]")
KANA = re.compile(r"[ぁ-んァ-ヶ]")
SMALL = "💬 細切れ作業（連絡・返信・小さなタスク）"


def task(tid, **kw):
    return {"id": tid, "title": f"Work {tid}", "status": "todo", "priority": "mid", "next_action": f"Step {tid}", **kw}


PROFILE = {"work_hours": {"start": "09:00", "end": "17:30"}, "lunch": {"start": "12:00", "end": "13:00"},
           "weekly_meetings": {"thu": [{"time": "10:00-11:00", "title": "Weekly"}]},
           "preferences": {"fill_ratio": 1, "min_block_minutes": 30, "buffer_minutes": 10, "notify_meetings": True, "notify_minutes": 5}}
PROJECTS = [{"id": "work", "name": "work", "status": "active", "tasks": [
    task("A-1", due="2026-12-01", estimate_h=1), task("A-2", status="doing"), task("A-3", inbox=True),
    task("A-4", due="2026-12-02", estimate_h=1), task("A-5", due="2026-12-11", priority="high", estimate_h=20)]}]


class Table(unittest.TestCase):
    def test_every_language_is_translated_with_the_same_placeholders(self):
        slots = lambda text: sorted(re.findall(r"\{(\w+)\}", text))
        for key, row in server_text.TEXTS.items():
            self.assertEqual(len(row), len(server_text.ORDER), key)
            for language, text in zip(server_text.ORDER, row):
                self.assertEqual(slots(text), slots(key), (language, key))
                self.assertIsNone((KANA if language.startswith("zh") else JA).search(text), (language, text))

    def test_every_text_the_server_asks_for_is_in_the_table(self):
        used = set()
        for f in (ROOT / "tools").rglob("*.py"):
            source = f.read_text(encoding="utf-8")
            if f.name != "server_text.py" and "server_text" in source:
                used |= {m for m in re.findall(r"""\bsay\((?:[^"'()]*(?:\(\)\["language"\])?[^"'()]*,\s*)?["']([^"'\n]+)["']""", source) if JA.search(m)}
        self.assertGreater(len(used), 25)
        used |= {tasks.CAP_MARK["short"], tasks.CAP_MARK["tight"], *webpush.AI_TITLES.values(), *server_text.PLAN_TITLES, SMALL[2:], "前日の持ち越し"}
        source = (ROOT / "tools/decide.py").read_text(encoding="utf-8")
        used |= set(re.findall(r'rank, why = \d, "([^"]+)"', source))
        self.assertEqual({text for text in used if text not in server_text.TEXTS}, set())
        self.assertIn(f'"{SMALL}"', (ROOT / "tools/plan_draft.py").read_text(encoding="utf-8"))

    def test_values_are_filled_once_and_unknown_languages_read_japanese(self):
        self.assertEqual(server_text.say("en", "{n}分後 {title}", n=5, title="{n} apples"), "In 5 min: {n} apples")
        self.assertEqual(server_text.say("xx", "許可待ち"), "許可待ち")
        self.assertEqual(server_text.date_with_weekday("ja", THU), "12/10（木）")
        self.assertEqual(server_text.date_with_weekday("en", THU), "Thu 12/10")
        self.assertEqual(server_text.date_with_weekday("de", THU), "Do 10.12.")
        self.assertEqual(server_text.plan_title("en", SMALL), "💬 Small tasks (messages, replies, quick jobs)")
        self.assertEqual(server_text.plan_title("en", "🎯 資料を直す"), "🎯 資料を直す")


class InLanguage(unittest.TestCase):
    def run_in(self, language, work):
        with TemporaryDirectory() as folder:
            data = Path(folder) / "data"
            (data / "daily").mkdir(parents=True)
            (data / "ui.yaml").write_text(f"language: {language}\n", encoding="utf-8")
            with patch.object(tasks, "DATA", data), patch.object(tasks, "GEN", data.parent / ".bridge"), patch.object(tasks, "UI_FILE", data / "ui.yaml"), \
                 patch.object(tasks, "load_profile", return_value=PROFILE), patch.object(tasks, "load_projects", return_value=PROJECTS), \
                 patch.object(tasks, "holidays", return_value=set()):
                return work(data)

    def draft(self, language):
        def work(data):
            made = tasks.plan_draft_make(THU, dt.datetime(2026, 12, 9, 19, 20))
            plan = tasks.parse_daily(data / "daily" / f"{THU}.md")
            return made["text"], plan, tasks.plan_events(THU)
        return self.run_in(language, work)

    def test_draft_goals_and_notes_are_in_the_display_language(self):
        for language in server_text.ORDER:
            text, plan, _ = self.draft(language)
            self.assertEqual(len(plan["goals"]), 2, language)
            self.assertGreaterEqual(len(plan["notes"]), 5, language)   # overdue, estimate, inbox, load
            for line in plan["goals"] + plan["notes"] + plan["changes"]:
                self.assertIsNone((KANA if language.startswith("zh") else JA).search(line), (language, line))
            self.assertEqual(plan_draft.status(text), "draft")   # the words the app looks for stay
            self.assertIn("昼休み", [b["title"] for b in plan["blocks"]])
        _, plan, _ = self.draft("en")
        self.assertEqual(plan["goals"][0], "Work on A-1 Work A-1 (overdue)")

    def test_draft_in_japanese_reads_as_before(self):
        _, plan, events = self.draft("ja")
        self.assertEqual(plan["goals"][0], "A-1 Work A-1 を進める（期限超過）")
        self.assertIn("期限超過が 2 件あります（下書きには2件まで）。今日の画面の「振り分ける」で期限を決め直してください。", plan["notes"])
        self.assertIn("見積が無いため仮に60分で置きました: A-2", plan["notes"])
        self.assertTrue(any(re.fullmatch(r"🔴 不足 12/11まで: 見積 [\d.]+h ／ 空き [\d.]+h", n) for n in plan["notes"]), plan["notes"])
        by = {e["key"].split("|")[0]: e for e in events}
        self.assertEqual(by["morning"]["title"], "おはようございます。ルールで作った今日の下書きがあります")
        self.assertIn("\n今日の画面で「このままでよい」か「AI と直す」を選べます\n期限超過 2件。", by["morning"]["body"])
        self.assertIn("5分後 10:00 🗓 Weekly", [e["title"] for e in events])
        self.assertTrue(by["midday"]["body"].startswith("午後の作業: A-"), by["midday"])
        self.assertIn("12/11（金）の計画を作ります", by["review"]["body"])

    def test_notifications_are_in_the_display_language(self):
        plan = ("# 2026-12-10(木)\n\n> 計画: 12/9 の棚卸で作成 / 朝の確認: 未\n\n## 時間割\n| 時間 | 内容 | タスク | 一手 |\n|---|---|---|---|\n"
                f"| 09:00-09:30 | {SMALL} | - | - |\n| 12:00-13:00 | 昼休み | - | - |\n| 13:00-14:00 | 🎯 Report | A-1 | - |\n")

        def events(data):
            empty = tasks.plan_events(THU)
            (data / "daily" / f"{THU}.md").write_text(plan, encoding="utf-8")
            return empty + tasks.plan_events(THU)
        for language in server_text.ORDER:
            sent = self.draft(language)[2] + self.run_in(language, events)
            self.assertGreater(len(sent), 12)
            for e in sent:
                self.assertIsNone((KANA if language.startswith("zh") else JA).search(e["title"] + e["body"]), (language, e))
        small = next(e for e in self.run_in("en", events) if "Small tasks" in e["title"])
        self.assertEqual(small["title"], "09:00 💬 Small tasks (messages, replies, quick jobs)")
        self.assertEqual(small["key"], f"start|09:00|{SMALL}")   # the record of what was sent does not depend on the language

    def test_phone_notifications_follow_the_workspace(self):
        with TemporaryDirectory() as folder, patch.object(webpush, "_deliver", return_value=1) as deliver:
            ws = Path(folder)
            webpush.chat(ws, "t", "done", "s")
            self.assertEqual(deliver.call_args.args[1]["title"], "PC の AI の作業が完了しました")
            (ws / "data").mkdir()
            (ws / "data/ui.yaml").write_text("language: en\n", encoding="utf-8")
            webpush.chat(ws, "t", "approval", "s")
            for state in webpush.AI_TITLES:
                webpush.phone_ai(ws, "d", "t", state)
                webpush.phone_ai(ws, "d", "t", state, notice="n")
            webpush.test(ws, "d")
            for call in deliver.call_args_list[1:]:
                self.assertIsNone(JA.search(call.args[1]["title"] + call.args[1]["body"]), call.args[1])


if __name__ == "__main__":
    unittest.main()
