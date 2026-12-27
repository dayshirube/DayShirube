"""Local Japanese speech for desktop chat. Windows setup requires an explicit request."""
from __future__ import annotations

import atexit
import json
import os
import select
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path

ROOT = Path.home() / ".cache" / "dayshirube" / "qwen3-tts"
_LOCK = threading.Lock()
_worker = None
_worker_iro = False
_idle = None


def available() -> bool:
    return (sys.platform == "darwin" and os.access(ROOT / "env/bin/python", os.X_OK)
            and (ROOT / "model/model.safetensors").is_file()
            and (ROOT / "model/speech_tokenizer/config.json").is_file())


def _close():
    global _worker
    proc, _worker = _worker, None
    if proc:
        if proc.poll() is None:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        proc.wait()
        proc.stdin.close()
        proc.stdout.close()


atexit.register(_close)


def _expire():
    with _LOCK:
        if _idle is threading.current_thread():
            _close()


def _start(*, prime=False, iro=False):
    global _worker, _worker_iro
    if _worker is not None and _worker_iro != iro:
        _close()
    if _worker is None or _worker.poll() is not None:
        _close()
        _worker_iro = iro
        _worker = subprocess.Popen(
            [str(ROOT / "env/bin/python"), "-I", str(Path(__file__).with_name("qwen_worker.py").resolve()),
             *(["--irodori"] if iro else ["--prime"] if prime else [])],
            cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            start_new_session=True, env={**os.environ, "HF_HUB_OFFLINE": "1", "PYTHONUTF8": "1"})
    return _worker


def _schedule_expiry():
    global _idle
    if _idle:
        _idle.cancel()
    _idle = threading.Timer(300, _expire)
    _idle.daemon = True
    _idle.start()


def _warmup(profile=None):
    # Only a newly launched worker primes its decoder. No chat text is submitted.
    if not available() or not _LOCK.acquire(blocking=False):
        return False
    try:
        if profile:
            _start(iro=True)
        else:
            _start(prime=True)
        _schedule_expiry()
        return True
    except OSError:
        return False
    finally:
        _LOCK.release()


def _cancel(proc, pending):
    """Reuse the model only after the cancelled request's final frame."""
    try:
        proc.stdin.write(b"\n")
        proc.stdin.flush()
        deadline = time.monotonic() + 2
        while True:
            while b"\n" in pending:
                line, pending = pending.split(b"\n", 1)
                if line == b'{"done":true}':
                    return True
            remaining = deadline - time.monotonic()
            if remaining <= 0 or not select.select([proc.stdout], [], [], remaining)[0]:
                return False
            data = os.read(proc.stdout.fileno(), 32768)
            if not data:
                return False
            pending += data
    except (OSError, ValueError):
        return False


def _stream(request, connection, write):
    """Serialize inference and keep the model loaded between interruptions."""
    global _idle
    with _LOCK:
        if _idle:
            _idle.cancel()
            _idle = None
        active = False
        try:
            proc = _start(iro=True) if request.get("profile") else _start()
            proc.stdin.write(json.dumps(request).encode() + b"\n")
            proc.stdin.flush()
            pending = b""
            active = True
            deadline = time.monotonic() + 120
            while True:
                ready, _, _ = select.select([proc.stdout, connection], [], [], 1)
                if time.monotonic() > deadline:
                    raise TimeoutError("Speech timed out")
                if connection in ready:
                    raise ConnectionError("Speech interrupted")
                if proc.stdout not in ready:
                    continue
                data = os.read(proc.stdout.fileno(), 32768)
                if not data:
                    raise ConnectionError("Speech worker stopped")
                deadline = time.monotonic() + 120
                pending += data
                while b"\n" in pending:
                    line, pending = pending.split(b"\n", 1)
                    active = line != b'{"done":true}'
                    write(line + b"\n")
                    if not active:
                        _schedule_expiry()
                        return
        except ConnectionError:
            if active and _cancel(proc, pending):
                _schedule_expiry()
            else:
                _close()
            raise
        except Exception:
            _close()
            raise


def irodori_available():
    root = ROOT.parent / "irodori-v5-small-8bit"
    return available() and all((root / f).is_file() for f in (
        "config.json", "model.safetensors", "dacvae/config.json", "dacvae/model.safetensors",
        "tokenizer/tokenizer.json", "tokenizer/tokenizer_config.json"))


def handle(handler):
    try:
        size = int(handler.headers.get("Content-Length") or 0)
        if not 0 < size <= 4096:
            raise ValueError
        req = json.loads(handler.rfile.read(size))
        if not isinstance(req, dict):
            raise ValueError
        windows = sys.platform == "win32"
        if windows:
            import windows_speech
            if req.get("action") == "status":
                return handler._json(200, windows_speech.status())
            if req.get("action") == "prepare":
                return handler._json(200, windows_speech.prepare())
            if req.get("action") == "warmup":
                return handler._json(200, {"started": windows_speech.warmup()})
            voice = req.get("voice", "F1")
            if voice not in windows_speech.VOICES or req.get("profile") is not None:
                raise ValueError
        if req.get("action") == "status":
            result = {"ready": available()}
            if req.get("profiles"):
                result["irodori"] = irodori_available()
            return handler._json(200, result)
        profile = req.get("profile")
        if profile is not None:
            from qwen_worker import IRODORI
            if not isinstance(profile, str) or profile not in IRODORI or not irodori_available():
                raise ValueError
        if req.get("action") == "warmup":
            return handler._json(200, {"started": _warmup(profile)})
        if profile and type(req.get("fast", True)) is not bool:
            raise ValueError
        text, rate = req.get("text"), req.get("rate", 1.08)
        if not isinstance(text, str) or not text.strip() or len(text) > 140:
            raise ValueError
        if type(rate) not in (int, float) or not 0.75 <= rate <= 1.3:
            raise ValueError
    except ValueError:
        return handler._json(400, {"error": "Invalid speech request"})
    if not (windows_speech.ready() if windows else available()):
        return handler._json(503, {"error": "Local voice unavailable"})
    handler.send_response(200)
    handler.send_header("Content-Type", "application/x-ndjson")
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("Connection", "close")
    handler.close_connection = True
    handler.end_headers()
    try:
        request = {"text": text, "rate": rate}
        if profile:
            request.update(profile=profile, fast=req.get("fast", True))
        if windows:
            windows_speech.stream({**request, "voice": voice}, handler.wfile.write)
        else:
            _stream(request, handler.connection, handler.wfile.write)
    except OSError:
        # The client treats a missing completion record as a failed synthesis.
        return
