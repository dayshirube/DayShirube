"""Overlapping chat list requests share a cold history cache."""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import tasks
import codex_stats


class SessionCacheTest(unittest.TestCase):
    def test_unchanged_cache_is_not_replaced_but_deleted_transcripts_are_removed(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(tasks, "_task_id_re", return_value=None), \
                patch.object(tasks, "claude_running", return_value={}):
            home = Path(tmp)
            log = home / "projects" / "demo" / "example.jsonl"
            log.parent.mkdir(parents=True)
            log.write_text('{"type":"user","timestamp":"2026-01-01T00:00:00Z","message":{"content":"test"}}\n')
            cache = home / "cache.json"
            tasks.claude_sessions(home, cache)
            os.utime(cache, (100, 100))
            self.assertEqual(tasks.claude_sessions(home, cache)[0]["turns"], 1)
            self.assertEqual(cache.stat().st_mtime, 100)
            log.unlink()
            self.assertEqual(tasks.claude_sessions(home, cache), [])
            self.assertNotIn(str(log), json.loads(cache.read_text()))

    def test_skill_counts_keep_dates_across_resumed_sessions(self):
        old = "2026-11-01T00:00:00Z"
        recent = "2026-12-19T15:00:00Z"
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp) / "session.jsonl"
            log.write_text("\n".join(json.dumps(row) for row in [
                {"type": "user", "timestamp": old, "message": {"content": "<command-name>/review</command-name>"}},
                {"type": "assistant", "timestamp": recent, "message": {"content": [
                    {"type": "tool_use", "name": "Skill", "input": {"skill": "review"}},
                ]}},
            ]))
            claude = tasks._cl_parse(log, None)
            self.assertEqual(claude["skills"], {"review": 2})
            self.assertEqual(claude["skill_days"], {"2026-11-01": {"review": 1}, "2026-12-20": {"review": 1}})

            log.write_text("\n".join(json.dumps(row) for row in [
                {"type": "event_msg", "timestamp": old, "payload": {"type": "user_message", "message": "$review"}},
                {"type": "event_msg", "timestamp": recent, "payload": {"type": "user_message", "message": "$review"}},
                {"type": "response_item", "timestamp": recent, "payload": {
                    "type": "function_call", "arguments": "cat skills/review/SKILL.md",
                }},
            ]))
            codex = codex_stats.parse(log, None, {"review"})
            self.assertEqual(codex["skills"], claude["skills"])
            self.assertEqual(codex["skill_days"], claude["skill_days"])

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

    def test_list_shows_newest_conversations_while_the_rest_is_read(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            folder = home / "projects" / "demo"
            folder.mkdir(parents=True)
            for i, name in enumerate(("old", "new")):
                log = folder / f"{name}.jsonl"
                log.write_text(json.dumps({"type": "user", "timestamp": f"2026-01-0{i + 1}T00:00:00Z", "message": {"content": name}}) + "\n")
                os.utime(log, (1000 + i, 1000 + i))
            cache, release, parse = home / "cache.json", threading.Event(), tasks._cl_parse

            def slow_parse(f, *args):
                if f.stem == "old":
                    self.assertTrue(release.wait(10))
                return parse(f, *args)

            def ready(wait):
                rows, reading = tasks.claude_sessions_ready(wait, home, cache)
                return [row["id"] for row in rows], reading

            with patch.object(tasks, "_task_id_re", return_value=None), \
                    patch.object(tasks, "_cl_parse", side_effect=slow_parse) as reader:
                self.assertEqual(ready(0.3), (["new"], True))
                self.assertEqual(ready(0.1), (["new"], True))   # joins the same read
                release.set()
                self.assertEqual(ready(10), (["new", "old"], False))
                self.assertEqual(reader.call_count, 2)

                # A conversation already in the cache is never reported as missing: wait for it instead.
                release.clear()
                with (folder / "old.jsonl").open("a") as stream:
                    stream.write("{}\n")
                threading.Timer(0.4, release.set).start()
                self.assertEqual(ready(0), (["new", "old"], False))

    def test_read_error_reaches_the_caller(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(tasks, "_cl_read_sessions", side_effect=OSError("broken")):
            for _ in range(2):
                with self.assertRaisesRegex(OSError, "broken"):
                    tasks.claude_sessions_ready(5, Path(tmp), Path(tmp) / "cache.json")

    def test_interrupted_first_read_continues_where_it_stopped(self):
        with tempfile.TemporaryDirectory() as tmp:
            home, parse = Path(tmp), tasks._cl_parse
            folder, cache = home / "projects" / "demo", home / "cache.json"
            folder.mkdir(parents=True)
            for i, name in enumerate(("old", "new")):
                log = folder / f"{name}.jsonl"
                log.write_text(json.dumps({"type": "user", "timestamp": f"2026-01-0{i + 1}T00:00:00Z", "message": {"content": name}}) + "\n")
                os.utime(log, (1000 + i, 1000 + i))
            clock = iter(range(0, 1000, 10))

            def stop_at_old(f, *args):
                if f.stem == "old":
                    raise KeyboardInterrupt
                return parse(f, *args)

            with patch.object(tasks, "_task_id_re", return_value=None):
                with patch.object(tasks, "_cl_parse", side_effect=stop_at_old), \
                        patch.object(tasks.time, "monotonic", side_effect=lambda: next(clock)), \
                        self.assertRaises(KeyboardInterrupt):
                    tasks.claude_sessions(home, cache)
                with patch.object(tasks, "_cl_parse", side_effect=parse) as reader:
                    self.assertEqual([r["id"] for r in tasks.claude_sessions(home, cache)], ["new", "old"])
                    self.assertEqual([c.args[0].stem for c in reader.call_args_list], ["old"])
            self.assertEqual([x.name for x in home.glob("*.part")], [])
