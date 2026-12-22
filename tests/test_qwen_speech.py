"""Exercise the local speech protocol without installing MLX or downloading weights."""
import io
import json
import socket
import sys
import tempfile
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

    def test_packed_projections_share_only_one_input(self):
        class Linear:
            mode, bits, group_size = "affine", 4, 64
            weight, scales, biases = Mock(shape=(8, 16)), Mock(), Mock()

            def __getitem__(self, name):
                return getattr(self, name)

            def __contains__(self, name):
                return hasattr(self, name)

        mx = Mock()
        mx.split.side_effect = [(1, 2, 3), (4, 5, 6)]
        nn = Mock(QuantizedLinear=Linear)
        q, k, v = worker._packed_projections(mx, nn, Linear(), Linear(), Linear())
        x = object()
        self.assertEqual((q(x), k(x), v(x)), (1, 2, 3))
        self.assertEqual(mx.quantized_matmul.call_count, 1)
        self.assertEqual(mx.split.call_args.args[1], [8, 16])
        self.assertEqual((q(x), k(x), v(x)), (4, 5, 6))
        self.assertEqual(mx.quantized_matmul.call_count, 2)
        unsupported = Linear()
        unsupported.bits = 8
        with self.assertRaises(ValueError):
            worker._packed_projections(mx, nn, Linear(), unsupported)

    def test_predictor_starts_fresh_and_forwards_only_current_state(self):
        original = Mock()
        keys, values = Mock(shape=(1, 8, 2, 128)), Mock()
        steps = [Mock(return_value=(i, [(keys, values)])) for i in range(2)]
        predictor = worker._VoicePredictor(original, steps)
        cache = [Mock()]
        self.assertEqual(predictor("a", cache, 0), (0, cache, 1))
        self.assertEqual(cache[0].offset, 2)
        self.assertEqual(predictor("b", cache, 1), (1, cache, 2))
        steps[1].assert_called_once_with("b", [(keys, values)])
        predictor("next", cache, 0)
        steps[0].assert_called_with("next", [])
        original.assert_not_called()

    def test_predictor_falls_back_without_losing_previous_codes(self):
        original = Mock()
        failed = Mock(side_effect=RuntimeError("compile failed"))
        predictor = worker._VoicePredictor(original, [Mock(), failed])
        cache = [Mock(keys="k", values="v", offset=2)]
        self.assertIs(predictor("a", cache, 1), original.return_value)
        original.assert_called_once_with("a", cache=cache, generation_step=1)
        self.assertEqual((cache[0].keys, cache[0].values, cache[0].offset), ("k", "v", 2))
        predictor("b", cache, 1)
        self.assertEqual(original.call_count, 2)
        failed.assert_called_once()

    def test_dictionary_is_model_only_and_invalidated_on_change(self):
        with tempfile.TemporaryDirectory() as root, patch("importlib.metadata.version", return_value="0.6.12"):
            path = Path(root) / "model"
            path.mkdir()
            (path / "config.json").write_text(json.dumps({
                "model_type": "qwen3_tts", "tts_model_size": "1b7",
                "tts_model_type": "custom_voice", "quantization": {"bits": 4}}))
            vocab = path / "vocab.json"
            vocab.write_text("first")
            tokenizer = type("Qwen2Tokenizer", (), {})()
            tokenizer.backend_tokenizer = Mock()
            tokenizer.backend_tokenizer.to_str.return_value = "dictionary"
            standard = Mock(return_value=Mock(tokenizer=tokenizer))
            with patch.object(worker, "_load_voice") as fast:
                self.assertIs(worker.load_voice(path, standard), standard.return_value)
                fast.assert_not_called()
                self.assertIs(worker.load_voice(path, standard), fast.return_value)
                fast.assert_called_once_with(path, b"dictionary")
                cache = Path(root) / "voice-tokenizer.cache"
                cache.write_bytes(cache.read_bytes() + b"x")
                self.assertIs(worker.load_voice(path, standard), standard.return_value)
                vocab.write_text("other")
                self.assertIs(worker.load_voice(path, standard), standard.return_value)
                self.assertEqual(fast.call_count, 1)
                fast.side_effect = ValueError("incompatible weights")
                self.assertIs(worker.load_voice(path, standard), standard.return_value)
                self.assertEqual(fast.call_count, 2)
                (path / "config.json").write_text("{}")
                self.assertIs(worker.load_voice(path, standard), standard.return_value)
                self.assertEqual(fast.call_count, 2)

    def test_local_voice_switch_keeps_speed_and_separates_replays(self):
        with tempfile.TemporaryDirectory() as root, patch.object(Path, "cwd", return_value=Path(root)), \
                patch.object(worker, "_render") as render:
            def emit_audio(model, request, emit, commands):
                emit(b"pcm")
                return True
            render.side_effect = emit_audio
            recent = {}
            for lower in (False, True):
                if lower:
                    (Path(root) / "low-flat-voice").touch()
                worker.synthesize(None, dict(text="hello", rate=1.2), io.BytesIO(), None, recent)
                self.assertEqual(render.call_args.args[1]["lower"], lower)
            self.assertEqual(len(recent), 2)
        self.assertEqual(worker._audio_filter(1.2, False), "atempo=1.2")
        self.assertEqual(worker._audio_filter(1.2, True),
                         "atempo=1.2,asetrate=22050,aresample=24000,atempo=1.088435")
        model = Mock()
        worker._generate(model, "hello", 640, lower=True)
        self.assertIn("抑揚を抑えて", model.generate.call_args.kwargs["instruct"])

    def test_replay_only_for_identical_text_and_rate_before_expiry(self):
        def render(model, request, emit, commands):
            emit(b"audio\n")
            return True

        recent = {}
        sender, commands = socket.socketpair()
        with sender, commands, patch.object(worker, "_render", side_effect=render) as run, \
                patch.object(worker.time, "monotonic", return_value=0) as clock:
            def speak(text, rate=1.08):
                out = io.BytesIO()
                worker.synthesize(None, dict(text=text, rate=rate), out, commands, recent)
                return out.getvalue()

            first = speak("hello")
            self.assertEqual(first, b'audio\n{"done":true}\n')
            self.assertEqual(speak("hello"), first)
            sender.sendall(b"\n")
            self.assertEqual(speak("hello"), b'{"done":true}\n')
            self.assertEqual(commands.recv(1), b"\n")
            self.assertEqual(run.call_count, 1)
            speak("hello", 1.2)
            speak("other")
            clock.return_value = 300
            speak("hello")
            self.assertEqual(run.call_count, 4)
            for i in range(10):
                speak(str(i))
            self.assertEqual(len(recent), 8)

    def test_interrupted_empty_and_long_audio_are_never_replayed(self):
        recent = {}
        for count, complete in [(1, False), (0, True), (101, True)]:
            def render(model, request, emit, commands):
                for _ in range(count):
                    emit(b"frame\n")
                return complete

            out = io.BytesIO()
            with patch.object(worker, "_render", side_effect=render):
                worker.synthesize(None, dict(text="hello", rate=1.08), out, None, recent)
            self.assertEqual(out.getvalue(), b"frame\n" * count + b'{"done":true}\n')
            self.assertFalse(recent)

    def test_profile_is_local_and_allowlisted(self):
        with patch.object(speech, "available", return_value=True), patch.object(
                speech, "irodori_available", return_value=True), patch.object(speech, "_stream") as stream:
            for profile in worker.IRODORI:
                handler = self.request(json.dumps({"text": "test", "profile": profile}).encode())
                speech.handle(handler)
                self.assertEqual(stream.call_args.args[0]["profile"], profile)
            self.assertEqual(stream.call_count, 6)
            stream.reset_mock()
            for profile in ("../bad", [], "unknown"):
                handler = self.request(json.dumps({"text": "test", "profile": profile}).encode())
                speech.handle(handler)
                self.assertEqual(handler._json.call_args.args[0], 400)
            stream.assert_not_called()

    def test_irodori_warmup_loads_only_the_selected_engine(self):
        with patch.object(speech, "available", return_value=True), patch.object(
                speech, "irodori_available", return_value=True), patch.object(
                speech, "_start") as start, patch.object(speech, "_schedule_expiry"):
            speech.handle(self.request(b'{"action":"warmup","profile":"03A"}'))
            start.assert_called_once_with(iro=True)
            start.return_value.stdin.write.assert_not_called()
            invalid = self.request(b'{"action":"warmup","profile":"unknown"}')
            speech.handle(invalid)
            self.assertEqual(invalid._json.call_args.args[0], 400)
            start.assert_called_once()

    def test_fast_profile_defaults_and_replays(self):
        with patch.object(speech, "available", return_value=True), patch.object(
                speech, "irodori_available", return_value=True), patch.object(speech, "_stream") as stream:
            speech.handle(self.request(b'{"profile":"03A","text":"test"}'))
            self.assertTrue(stream.call_args.args[0]["fast"])
            invalid = self.request(b'{"profile":"03A","text":"test","fast":"false"}')
            speech.handle(invalid)
            self.assertEqual(invalid._json.call_args.args[0], 400)
            stream.assert_called_once()
        with patch.object(worker, "_render") as render:
            def emit_audio(model, request, emit, commands):
                emit(b"pcm")
                return True
            render.side_effect = emit_audio
            recent = {}
            for fast in (True, False):
                worker.synthesize(None, dict(profile="03A", text="test", rate=1, fast=fast),
                                  io.BytesIO(), None, recent)
            self.assertEqual(len(recent), 2)

    def test_probe_does_not_load_model(self):
        handler = self.request(b'{"action":"status"}')
        with patch.object(speech, "available", return_value=True), patch.object(speech, "_start") as start:
            speech.handle(handler)
        handler._json.assert_called_once_with(200, {"ready": True})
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
