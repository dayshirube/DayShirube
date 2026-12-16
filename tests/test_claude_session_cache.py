"""Overlapping chat list requests share a cold history cache."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import tasks


class SessionCacheTest(unittest.TestCase):
    def test_concurrent_first_load_parses_each_transcript_once(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            log = home / "projects" / "demo" / "example.jsonl"
            log.parent.mkdir(parents=True)
            log.write_text('{"type":"user","timestamp":"2026-01-01T00:00:00Z","message":{"content":"test"}}\n')
            cache = home / "cache.json"
            parsing = threading.Event()
            release = threading.Event()
            duplicate = threading.Event()
            parse = tasks._cl_parse

            def slow_parse(*args):
                if parsing.is_set():
                    duplicate.set()
                parsing.set()
                self.assertTrue(release.wait(5))
                return parse(*args)

            with patch.object(tasks, "_task_id_re", return_value=None), \
                    patch.object(tasks, "_cl_parse", side_effect=slow_parse) as reader, \
                    ThreadPoolExecutor(max_workers=2) as pool:
                first = pool.submit(tasks.claude_sessions, home, cache)
                self.assertTrue(parsing.wait(5))
                second = pool.submit(tasks.claude_sessions, home, cache)
                duplicate.wait(0.2)
                release.set()
                self.assertEqual(first.result(), second.result())
                self.assertEqual(first.result()[0]["first"], "test")
                self.assertEqual(reader.call_count, 1)
                with log.open("a") as stream:
                    stream.write('{"type":"user","message":{"content":"next"}}\n')
                self.assertEqual(tasks.claude_sessions(home, cache)[0]["turns"], 2)
