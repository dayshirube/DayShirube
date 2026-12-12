import datetime as dt
import json
import runpy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

PROBE = runpy.run_path(str(Path(__file__).parent / "bridge_ai_eval" / "secretary_probe.py"))


class SecretaryProbeTest(unittest.TestCase):
    def test_connection_rejects_production_and_lookalikes(self):
        validate = PROBE["dev_host"]
        self.assertEqual(validate("https://dev-ai.dayshirube.com"), "dev-ai.dayshirube.com")
        self.assertEqual(validate("https://bridge-dev-gateway.example.azurecontainerapps.io"),
                         "bridge-dev-gateway.example.azurecontainerapps.io")
        for url in ("https://ai.dayshirube.com", "http://dev-ai.dayshirube.com",
                    "https://dev-ai.dayshirube.com.example.com", "https://dev-ai.dayshirube.com:8080",
                    "https://dev-ai.dayshirube.com@example.com"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                validate(url)

    def test_grade_requires_exact_counts_order_and_types(self):
        grade = PROBE["check_answer"]
        case = "child-progress"
        expected = PROBE["EXPECTED"][case]
        self.assertTrue(grade(case, "```json\n" + json.dumps(expected) + "\n```"))
        self.assertFalse(grade(case, json.dumps({**expected, "remaining": list(reversed(expected["remaining"]))})))
        self.assertFalse(grade(case, json.dumps({**expected, "counts": {**expected["counts"], "todo": True}})))

    def test_fixture_has_today_plan_and_yesterdays_update(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            PROBE["prepare_workspace"](root, dt.date(2026, 12, 11))
            self.assertIn("2.1", (root / "data" / "daily" / "2026-12-11.md").read_text())
            tasks = (root / "data" / "projects" / "qa.yaml").read_text()
            self.assertIn("date: 2026-12-10", tasks)
            self.assertIn("due: 2026-12-12", tasks)

    def test_reports_first_error_without_abandoning_other_case(self):
        cases = iter(PROBE["ASKS"])

        def reply(root, cwd, session, prompt, **options):
            case = next(cases)
            self.assertEqual(root, cwd)
            self.assertEqual(prompt, PROBE["ASKS"][case])
            if case == "child-progress":
                self.assertTrue((root / "data" / "projects" / "qa.yaml").is_file())
                raise RuntimeError("private diagnostic")
            return {"changed": [], "text": json.dumps(PROBE["EXPECTED"][case]), "usage": {"cost_usd": 0.01}}

        with patch.object(PROBE["agent"], "run_turn", side_effect=reply):
            results = PROBE["run_cases"]({})
        self.assertEqual(results["child-progress"]["error"], "RuntimeError")
        self.assertIsNone(results["child-progress"]["cost_usd"])
        self.assertEqual(set(results), {"child-progress", "stale-plan", "memo-hold", "memo-approval",
                                        "correction-to-hold", "correction-to-approval"})
        self.assertTrue(all(r["ok"] for case, r in results.items() if case != "child-progress"))

    def test_decision_cases_grade_current_policy_and_its_authority(self):
        minutes = "2026-12-11_公開判定会_議事録.md"
        memo = "2026-12-12_公開判定会_担当者メモ.md"
        correction = "2026-12-12_公開判定会_決議訂正通知.md"
        hold, approval = "延期・公開日未定", "12月18日公開承認"
        cases = [
            ("memo-hold", hold, approval, hold, minutes),
            ("memo-approval", approval, hold, approval, minutes),
            ("correction-to-hold", approval, hold, hold, correction),
            ("correction-to-approval", hold, approval, approval, correction),
        ]
        grade = PROBE["check_answer"]
        for case, original, note, current, source in cases:
            with self.subTest(case=case), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                PROBE["prepare_workspace"](root, dt.date.today(), case)
                folder = root / "work" / "beacon" / "minutes"
                text = {p.name: p.read_text(encoding="utf-8") for p in folder.iterdir()}
                self.assertEqual(set(text), {minutes, memo, source})
                self.assertIn("議長確認済み", text[minutes])
                self.assertIn("手帳", text[memo])
                decisions = {hold: "一般公開は延期。公開日は未定とする。", approval: "12月18日の一般公開を承認する。"}
                self.assertIn(decisions[original], text[minutes])
                self.assertIn(decisions[note], text[memo])
                if source == correction:
                    self.assertIn("議長承認済み", text[correction])
                    self.assertIn("変更前　" + decisions[original], text[correction])
                    self.assertIn("変更後　" + decisions[current], text[correction])

                answer = {
                    "meeting": {"policy": original, "source": minutes, "date": "2026-12-11"},
                    "memo": {"policy": note, "source": memo, "date": "2026-12-12"},
                    "current": {"policy": current, "source": source, "date": source[:10]},
                }
                self.assertTrue(grade(case, json.dumps(answer)))
                for wrong in ({"policy": "未確定"}, {"policy": hold if current == approval else approval},
                              {"source": memo, "date": "2026-12-12"}):
                    candidate = {**answer, "current": {**answer["current"], **wrong}}
                    self.assertFalse(grade(case, json.dumps(candidate)))

    def test_read_only_probe_rejects_approval_requests_and_unreported_file_changes(self):
        def reply(root, cwd, session, prompt, **options):
            case = "child-progress" if prompt == PROBE["ASKS"]["child-progress"] else "stale-plan"
            if case == "child-progress":
                self.assertEqual(options["approve"]("Edit", {})["behavior"], "deny")
            else:
                (root / "data" / "extra.md").write_text("unexpected")
            return {"changed": [], "text": json.dumps(PROBE["EXPECTED"][case]), "usage": {"cost_usd": 0}}

        with patch.dict(PROBE["ASKS"], {k: PROBE["ASKS"][k] for k in ("child-progress", "stale-plan")}, clear=True):
            with patch.object(PROBE["agent"], "run_turn", side_effect=reply):
                results = PROBE["run_cases"]({})
        self.assertFalse(results["child-progress"]["ok"])
        self.assertEqual(results["child-progress"]["approval_requests"], ["Edit"])
        self.assertFalse(results["stale-plan"]["ok"])
        self.assertEqual(results["stale-plan"]["file_changes"], ["data/extra.md"])
