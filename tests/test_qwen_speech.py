"""Exercise the local speech protocol without installing MLX or downloading weights."""
import io
import json
import socket
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import qwen_speech as speech  # noqa: E402
import qwen_worker as worker  # noqa: E402


class QwenSpeechTest(unittest.TestCase):
    def request(self, data):
        handler = Mock()
        handler.rfile = io.BytesIO(data)
        handler.headers = {"Content-Length": str(len(data))}
        return handler

    def test_probe_does_not_load_model(self):
        handler = self.request(b'{"action":"status"}')
        with patch.object(speech, "available", return_value=True), patch.object(speech, "_start") as start:
            speech.handle(handler)
        handler._json.assert_called_once_with(200, {"ready": True, "autoRead": (speech.ROOT / "auto-read").is_file()})
        start.assert_not_called()

    def test_warmup_preloads_once_without_sending_text(self):
        handler = self.request(b'{"action":"warmup"}')
        with patch.object(speech, "available", return_value=True), patch.object(speech, "_start") as start, \
                patch.object(speech, "_schedule_expiry") as expire:
            speech.handle(handler)
        start.assert_called_once_with(prime=True)
        start.return_value.stdin.write.assert_not_called()
        expire.assert_called_once()
        handler._json.assert_called_once_with(200, {"started": True})

    def test_prime_only_on_explicit_cold_start(self):
        proc = Mock()
        proc.poll.return_value = None
        with patch.object(speech, "_worker", None), patch.object(speech.subprocess, "Popen", return_value=proc) as launch:
            speech._start(prime=True)
            speech._start(prime=True)
            speech._start()
            launch.assert_called_once()
            self.assertIn("--prime", launch.call_args.args[0])
            proc.stdin.write.assert_not_called()
            speech._worker = None
            speech._start()
            self.assertNotIn("--prime", launch.call_args.args[0])

    def test_prime_discards_audio_and_yields_to_a_waiting_request(self):
        model = Mock()
        model.generate.return_value = iter([Mock(audio=b"discard")])
        sender, commands = socket.socketpair()
        with sender, commands:
            worker.prime(model, commands)
            self.assertEqual(model.generate.call_args.kwargs["max_tokens"], 6)
            self.assertEqual(model.generate.call_args.kwargs["voice"], "ono_anna")
            sender.sendall(b"real request\n")
            worker.prime(model, commands)
            model.generate.assert_called_once()
            self.assertEqual(commands.recv(32), b"real request\n")

    def test_codex_marks_progress_but_not_reply_for_speech(self):
        import agents
        agent, state = agents.Codex(), {}
        item = {"type": "agent_message", "id": "work", "phase": "commentary"}
        agent.parse({"type": "item.started", "item": item}, state)
        event = agent.parse({"type": "item.delta", "item": {"id": "work", "text": "progress"}}, state)
        self.assertEqual(event[0]["phase"], "commentary")
        self.assertEqual(agent.parse({"type": "item.completed", "item": item}, state)[0]["phase"], "commentary")
        reply = agent.parse({"type": "item.delta", "item": {"id": "answer", "text": "reply"}}, state)
        self.assertNotIn("phase", reply[0])

    def test_reject_invalid_input_before_inference(self):
        for data in [b"", b"[1]", b"x" * 4097, b'{"text":" "}', b'{"text":"x","rate":true}',
                     b'{"text":"x","rate":1.4}', json.dumps({"text": "声" * 141}).encode()]:
            handler = self.request(data)
            with patch.object(speech, "_stream") as stream:
                speech.handle(handler)
            self.assertEqual(handler._json.call_args.args[0], 400)
            stream.assert_not_called()

    def test_paragraph_and_rate_only(self):
        handler = self.request(b'{"text":"hello","model":"other"}')
        with patch.object(speech, "available", return_value=True), patch.object(speech, "_stream") as stream:
            speech.handle(handler)
        stream.assert_called_once_with({"text": "hello", "rate": 1.08}, handler.connection, handler.wfile.write)
        handler.send_header.assert_any_call("Cache-Control", "no-store")
        self.assertTrue(handler.close_connection)

    def test_cancel_drains_tail_and_reuses_worker(self):
        client, server = socket.socketpair()
        worker, reader = socket.socketpair()
        proc = Mock(stdin=io.BytesIO(), stdout=reader)
        with client, server, worker, reader, patch.object(speech, "_start", return_value=proc), \
                patch.object(speech, "_close") as close, patch.object(speech, "_idle", None), \
                patch.object(speech, "_schedule_expiry") as expire:
            sent = []
            worker.sendall(b'{"pcm":"old"}\n{"done":true}\n')
            client.close()
            with self.assertRaises(ConnectionError):
                speech._stream({}, server, sent.append)
            self.assertTrue(proc.stdin.getvalue().endswith(b"\n\n"))
            expire.assert_called_once()
            close.assert_not_called()
            self.assertEqual(sent, [])
            peer, other = socket.socketpair()
            with peer, other:
                worker.sendall(b'{"pcm":"new"}\n{"done":true}\n')
                speech._stream({}, other, sent.append)
            self.assertEqual(sent, [b'{"pcm":"new"}\n', b'{"done":true}\n'])

    def test_cancel_waits_for_complete_marker(self):
        proc = Mock(stdin=io.BytesIO())
        with patch.object(speech.select, "select", return_value=([proc.stdout], [], [])), \
                patch.object(speech.os, "read", return_value=b'true}\n'):
            self.assertTrue(speech._cancel(proc, b'{"done":'))
        with patch.object(speech.select, "select", return_value=([], [], [])):
            self.assertFalse(speech._cancel(proc, b""))

    def test_partial_frames_and_disconnect(self):
        client, server = socket.socketpair()
        worker, reader = socket.socketpair()
        proc = Mock(stdin=io.BytesIO(), stdout=reader)
        with client, server, worker, reader, patch.object(speech, "_start", return_value=proc), \
                patch.object(speech, "_close") as close, patch.object(speech, "_idle", None), \
                patch.object(speech.threading, "Timer"):
            sent = []
            worker.sendall(b'{"pcm":"AA')
            with patch.object(speech.os, "read", side_effect=[b'{"pcm":"AA', b'AA"}\n{"done":true}\n']):
                speech._stream({}, server, sent.append)
            self.assertEqual(sent, [b'{"pcm":"AAAA"}\n', b'{"done":true}\n'])
            client.close()
            worker.close()
            with self.assertRaises(ConnectionError):
                speech._stream({}, server, sent.append)
            close.assert_called_once()


if __name__ == "__main__":
    unittest.main()
