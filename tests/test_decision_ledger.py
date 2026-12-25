"""Decision ledger: only decisions in force are handed over, and old ones never appear without their successor."""
from contextlib import redirect_stdout
import datetime as dt
import io
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import decision_ledger as ledger
import tasks


class Ledger(unittest.TestCase):
    def setUp(self):
        self.data = Path(self.enterContext(tempfile.TemporaryDirectory()))

    def add(self, text, **kw):
        return ledger.add(self.data, text, **{"project": "dev", **kw})[0]["id"]

    def test_replaced_and_dropped_decisions_leave_the_brief(self):
        old = self.add("中継は外部サービスを使う")
        new = self.add("中継は自前にする", replaces=[old])
        gone = self.add("告知は土曜にする")
        ledger.drop(self.data, gone, "延期")
        self.add("別の大枠の決定", project="other")
        brief = ledger.brief(self.data, "dev", "decision")
        self.assertIn(new, brief)
        for text in ("外部サービス", "土曜", "別の大枠"):
            self.assertNotIn(text, brief)

    def test_find_shows_the_current_decision_even_when_only_the_old_one_matches(self):
        old = self.add("公開は招待制で始める")
        mid = self.add("登録は申請順に受け付ける", replaces=[old])
        new = self.add("誰でも使えるようにする", replaces=[mid])
        lines = ledger.find_text(self.data, "招待制").splitlines()
        self.assertTrue(lines[0].startswith(f"- {new}"))
        self.assertIn(f"無効: {mid}", next(x for x in lines if x.startswith(f"- {old}")))

    def test_same_text_is_kept_once(self):
        self.assertEqual(self.add("色は青"), self.add("色は 青".replace(" ", "")))
        self.assertEqual(len(ledger.load(self.data)), 1)

    def test_bad_links_are_rejected_without_saving(self):
        old = self.add("案Aにする")
        new = self.add("案Bにする", replaces=[old])
        other = self.add("案Cにする")
        for row, olds in ((old, [new]), (new, [new]), (new, ["D-999"]), (other, [old])):
            with self.assertRaises(ValueError):
                ledger.replace(self.data, row, olds)
        self.assertEqual({r["id"] for r in ledger.active(ledger.load(self.data))}, {new, other})

    def test_long_text_is_rejected(self):
        with self.assertRaises(ValueError):
            self.add("あ" * (ledger.TEXT_MAX + 1))

    def test_brief_stays_within_its_budget(self):
        for i in range(60):
            self.add(f"{i}番の方針は" + "長い説明" * 20)
        brief = ledger.brief(self.data, "dev", "decision")
        self.assertLess(len(brief), ledger.BRIEF_CHARS + 300)
        self.assertIn("ほか", brief)

    def test_missed_skips_recorded_and_undecided_lines(self):
        self.add("青にする", task="DEV-1", date="2026-01-05")
        log = lambda day, note: {"date": dt.date.fromisoformat(day), "note": note}
        projects = [{"tasks": [{"id": "DEV-1", "log": [log("2026-01-05", "決定: 青にする")]},
                               {"id": "DEV-2", "log": [log("2026-01-05", "本人の決定: 赤はやめる"), log("2026-01-05", "色は未決定"),
                                                       log("2026-01-05", "動作を確認"), log("2025-12-01", "決定: 古い")]}]}]
        self.assertEqual([x[2] for x in ledger.missed(self.data, projects, dt.date(2026, 1, 1))], ["本人の決定: 赤はやめる"])


class Commands(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        data = root / "data"
        (data / "projects").mkdir(parents=True)
        self.project = data / "projects" / "dev.yaml"
        self.project.write_text("id: dev\nprefix: DEV\nname: 開発\ntasks:\n  - id: DEV-1\n    title: 作業\n    status: todo\n", encoding="utf-8")
        (data / "profile.yaml").write_text("{}\n", encoding="utf-8")
        (root / "work").mkdir()
        self.work = root / "work"
        (data / "folders.yaml").write_text(f"folders:\n  - path: {self.work}\n    project: dev\n", encoding="utf-8")
        for name, value in (("ROOT", root), ("DATA", data), ("GEN", root / ".bridge"), ("PROJECTS", data / "projects"), ("CLAUDE_HOME", root / "claude"),
                            ("REC_FILE", data / "recurring.yaml"), ("pack_hooks", lambda *args: [])):
            self.enterContext(patch.object(tasks, name, value))
        self.enterContext(patch("codex_stats.codex_home", return_value=root / "codex"))

    def run_cli(self, *args):
        out = io.StringIO()
        with redirect_stdout(out):
            code = tasks.main(["tasks.py", *args])
        self.assertEqual(code, 0, out.getvalue())
        return out.getvalue()

    def test_worklog_records_suggests_and_hands_over(self):
        self.run_cli("worklog", "DEV-1", "--log", "検討", "--decision", "中継は外部サービスを使う")
        out = self.run_cli("worklog", "DEV-1", "--log", "見直し", "--decision", "中継は自前にする", "--why", "費用のため")
        self.assertIn("D-001 中継は外部サービスを使う", out)
        self.run_cli("decision", "replace", "D-002", "D-001")
        brief = self.run_cli("folder-tasks", str(self.work), "--brief")
        self.assertIn("D-002 中継は自前にする", brief)
        self.assertNotIn("外部サービス", brief)

    def test_log_is_kept_when_the_decision_is_rejected(self):
        out = self.run_cli("worklog", "DEV-1", "--log", "検討した", "--decision", "あ" * 200)
        self.assertIn("台帳に残せませんでした", out)
        self.assertIn("検討した", self.project.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
