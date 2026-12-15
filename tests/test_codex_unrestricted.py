"""Check that unrestricted access is explicit and local-only."""
import io
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import agents
import codex_chat
import tasks


class CodexUnrestrictedTests(unittest.TestCase):
    def test_option_is_exposed(self):
        self.assertIn('unrestricted', dict(agents.Codex.modes))

    def test_remote_request_is_rejected(self):
        with self.assertRaises(ValueError):
            tasks.chat_start_request({'mode': 'unrestricted'}, local_controls=False)

    def test_thread_policy_is_explicit(self):
        class Process:
            stdin = io.StringIO()
            stdout = iter([json.dumps({'id': 1, 'result': {}})])
        proc = Process()
        with patch.object(codex_chat, "_close"):
            list(codex_chat.events(proc, None, cwd=Path('/tmp'), session=None, model=None, effort=None,
                                   message='test', images=[], sandbox='danger-full-access'))
        packets = [json.loads(line) for line in proc.stdin.getvalue().splitlines()]
        thread = next(p for p in packets if p.get('method') == 'thread/start')
        self.assertEqual(thread['params']['sandbox'], 'danger-full-access')
        self.assertEqual(thread['params']['approvalPolicy'], 'never')

if __name__ == '__main__':
    unittest.main()
