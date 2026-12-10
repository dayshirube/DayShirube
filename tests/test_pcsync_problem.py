"""PC sync: the Today banner stays quiet for short network failures and shows one short line otherwise."""
import datetime as dt
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import pcsync


def ago(minutes: int) -> str:
    return (dt.datetime.now() - dt.timedelta(minutes=minutes)).isoformat(timespec="seconds")


class Problem(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.gen = Path(self.tmp.name)
        for name in ("has_remote", "merging"):
            p = patch.object(pcsync, name, return_value=name == "has_remote")
            p.start()
            self.addCleanup(p.stop)

    def problem(self, **st) -> str:
        with patch.object(pcsync, "load_state", return_value=st):
            return pcsync.problem(self.gen, self.gen)

    def test_proxy_failure_is_quiet_at_first(self):
        err = "送り出せません（fatal: unable to access 'https://example.invalid/x.git/': CONNECT tunnel failed, response 403）"
        self.assertEqual(self.problem(error=err, error_since=ago(5), last_push=ago(10)), "")

    def test_long_network_failure_is_short_and_hides_raw_output(self):
        err = "送り出せません（fatal: unable to access 'https://example.invalid/x.git/': Could not resolve host）"
        msg = self.problem(error=err, error_since=ago(130), last_push=ago(140))
        self.assertIn("2時間", msg)
        self.assertNotIn("fatal", msg)
        self.assertNotIn("gh auth", msg)

    def test_auth_failure_shows_right_away(self):
        err = "送り出せません（fatal: Authentication failed for 'https://example.invalid/x.git/'）"
        msg = self.problem(error=err, error_since=ago(1), last_push=ago(10))
        self.assertIn("gh auth login", msg)
        self.assertNotIn("fatal", msg)

    def test_error_since_keeps_first_failure_and_clears_on_success(self):
        pcsync._save_state(self.gen, error="x", error_at=ago(90))
        pcsync._save_state(self.gen, error="y", error_at=ago(1))
        self.assertEqual(pcsync.load_state(self.gen)["error_since"][:16], ago(90)[:16])
        pcsync._save_state(self.gen, error=None, error_at=None)
        self.assertNotIn("error_since", pcsync.load_state(self.gen))


if __name__ == "__main__":
    unittest.main()
