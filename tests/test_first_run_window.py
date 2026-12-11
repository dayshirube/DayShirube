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
        self.ws = Path("/tmp/dayshirube-test-workspace").resolve()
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

    def test_fresh_windows_desktop_opens_the_intro(self):
        with mock.patch.object(first_run.sys, "platform", "win32"), \
                mock.patch.object(first_run.subprocess, "CREATE_NO_WINDOW", 0, create=True), \
                mock.patch.object(first_run, "is_workspace", return_value=False), \
                mock.patch.object(first_run, "serving_root", return_value=str(self.ws)), \
                mock.patch.object(first_run, "create_workspace"):
            code, out = run_main(["--desktop", "--port", "8791"])
        self.assertEqual(code, 0)
        self.assertIn("DAYSHIRUBE_READY=http://localhost:8791/#/start?step=intro\n", out)
        self.open_browser.assert_not_called()

    def test_fresh_mac_workspace_only_gets_terminal_launcher_in_browser_mode(self):
        for args, expects_launcher in [(["--window"], False), ([], True)]:
            with self.subTest(args=args), \
                    mock.patch.object(first_run.sys, "platform", "darwin"), \
                    mock.patch.object(first_run, "is_workspace", side_effect=[False, True]), \
                    mock.patch.object(first_run, "serving_root", return_value=str(self.ws)), \
                    mock.patch.object(first_run.subprocess, "run", return_value=mock.Mock(returncode=0)) as setup:
                code, _ = run_main(args)
                self.assertEqual(code, 0)
                self.assertEqual("--mac-launcher" in setup.call_args.args[0], expects_launcher)

    def test_explicit_mac_workspace_does_not_change_the_default_during_setup(self):
        cases = [(["--workspace", str(self.ws)], {}), ([], {"BRIDGE_HOME": str(self.ws)}), ([], {})]
        for args, env in cases:
            with self.subTest(args=args, env=env), \
                    mock.patch.dict(first_run.os.environ, env, clear=True), \
                    mock.patch.object(first_run.sys, "platform", "darwin"), \
                    mock.patch.object(first_run, "is_workspace", side_effect=[False, True]), \
                    mock.patch.object(first_run, "serving_root", return_value=str(self.ws)), \
                    mock.patch.object(first_run.subprocess, "run", return_value=mock.Mock(returncode=0)) as setup:
                run_main(["--window", *args])
                self.assertEqual("--keep-default" in setup.call_args.args[0], bool(args or env))

    def test_workspace_setup_is_skipped_if_another_workspace_is_using_the_port(self):
        with mock.patch.object(first_run, "is_workspace", return_value=False), \
                mock.patch.object(first_run, "serving_root", return_value="/somewhere/else"), \
                mock.patch.object(first_run, "create_workspace") as create_workspace:
            with self.assertRaisesRegex(SystemExit, "8791"):
                run_main(["--window", "--port", "8791"])
        self.assertFalse(create_workspace.called)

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
