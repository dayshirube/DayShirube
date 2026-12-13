"""Memo tests must not write to a workspace loaded before test discovery."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class MemoIsolation(unittest.TestCase):
    def test_preloaded_workspace_is_unchanged(self):
        core = Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as temp:
            workspace = Path(temp)
            (workspace / 'data').mkdir()
            (workspace / 'data' / 'profile.yaml').write_text('{}\n', encoding='utf-8')
            env = dict(os.environ, BRIDGE_HOME=str(workspace))
            script = (
                "import sys, unittest; sys.path.insert(0, 'tools'); import tasks; "
                "loader = unittest.TestLoader(); suite = unittest.TestSuite(["
                "loader.discover('tests', pattern='test_memo_pages.py'), "
                "loader.discover('tests', pattern='test_memo_versions.py')]); "
                "result = unittest.TextTestRunner().run(suite); sys.exit(not result.wasSuccessful())"
            )
            result = subprocess.run([sys.executable, '-c', script], cwd=core, env=env,
                                    capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertFalse((workspace / 'data' / 'memos').exists())


if __name__ == '__main__':
    unittest.main()
