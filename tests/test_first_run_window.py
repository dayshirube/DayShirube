"""first_run.py --window（Mac の DayShirube.app の窓用）: ブラウザを開かず、アドレスとエラーを標準出力で窓のアプリに渡す"""
import contextlib
import io
import json
from pathlib import Path
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import first_run


def run_main(argv):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = first_run._main(argv)
    return code, out.getvalue()


class WindowTest(unittest.TestCase):
    def setUp(self):
        self.ws = Path("/tmp/dayshirube-test-workspace")
        patches = [
            mock.patch.object(first_run, "ensure_yaml"),
            mock.patch.object(first_run, "find_workspace", return_value=self.ws),
            mock.patch.object(first_run, "is_workspace", return_value=True),
            mock.patch.object(first_run, "open_browser"),
        ]
        self.mocks = [p.start() for p in patches]
        self.open_browser = self.mocks[3]
        for p in patches:
            self.addCleanup(p.stop)

    def test_running_server_is_reported_without_opening_a_browser(self):
        with mock.patch.object(first_run, "serving_root", return_value=str(self.ws)):
            code, out = run_main(["--window", "--port", "8791"])
        self.assertEqual(code, 0)
        self.assertIn("DAYSHIRUBE_READY=http://localhost:8791/\n", out)
        self.open_browser.assert_not_called()

    def test_without_window_the_browser_is_opened(self):
        with mock.patch.object(first_run, "serving_root", return_value=str(self.ws)):
            code, out = run_main(["--port", "8791"])
        self.assertEqual(code, 0)
        self.assertNotIn("DAYSHIRUBE_READY", out)
        self.open_browser.assert_called_once_with("http://localhost:8791/")

    def test_port_used_by_another_app_is_an_error(self):
        with mock.patch.object(first_run, "serving_root", return_value="/somewhere/else"):
            with self.assertRaises(SystemExit):
                run_main(["--window", "--port", "8791"])


class AlertTest(unittest.TestCase):
    def test_window_errors_go_to_stdout_as_json(self):
        out = io.StringIO()
        with mock.patch.object(sys, "argv", ["first_run.py", "--window"]), contextlib.redirect_stdout(out), \
                mock.patch.object(first_run.subprocess, "run") as run:
            first_run.alert("開けませんでした\n理由")
        run.assert_not_called()   # ダイアログ（osascript）は出さない。窓のアプリが見せる
        line = out.getvalue().strip()
        self.assertTrue(line.startswith("DAYSHIRUBE_ERROR="))
        self.assertEqual(json.loads(line.split("=", 1)[1]), "開けませんでした\n理由")

    def test_other_launches_still_use_a_dialog(self):
        with mock.patch.object(sys, "argv", ["first_run.py"]), mock.patch.object(first_run.subprocess, "run") as run:
            first_run.alert("x")
        run.assert_called_once()


if __name__ == "__main__":
    unittest.main()
