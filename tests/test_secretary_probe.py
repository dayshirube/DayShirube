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
        def reply(root, cwd, session, prompt, **options):
            self.assertEqual(root, cwd)
            self.assertTrue((root / "data" / "projects" / "qa.yaml").is_file())
            self.assertEqual(options["approve"]()["behavior"], "deny")
            if prompt == PROBE["ASKS"]["child-progress"]:
                raise RuntimeError("private diagnostic")
            return {"changed": [], "text": json.dumps(PROBE["EXPECTED"]["stale-plan"]), "usage": {"cost_usd": 0.01}}

        with patch.object(PROBE["agent"], "run_turn", side_effect=reply):
            results = PROBE["run_cases"]({})
        self.assertEqual(results["child-progress"]["error"], "RuntimeError")
        self.assertIsNone(results["child-progress"]["cost_usd"])
        self.assertTrue(results["stale-plan"]["ok"])
