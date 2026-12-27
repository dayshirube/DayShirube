"""Opt-in Japanese neural speech on Windows x64. Download only at setup, synthesize in a private CPU worker."""
from __future__ import annotations

import atexit
import base64
import hashlib
import json
import os
from pathlib import Path
import queue
import subprocess
import sys
import tempfile
import threading
import urllib.request
import zipfile

ASSETS = Path(__file__).with_name("windows_speech_assets.json")
ROOT = Path.home() / ".cache" / "dayshirube" / "supertonic-3" / "1.3.1"
VOICES = tuple(f"{gender}{i}" for gender in "FM" for i in range(1, 6))
_setup = threading.Lock()
_preparing = False
_failed = False
_lock = threading.Lock()
_process = None
_idle = None


def ready():
    return (ROOT / "installed").is_file() and (ROOT / "onnx/vocoder.onnx").is_file()


def status():
    return {"engine": "supertonic", "voices": VOICES, "ready": ready(), "preparing": _preparing, "failed": _failed}


def _fetch(name, asset, stage):
    dest = stage / name
    dest.parent.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256()
    req = urllib.request.Request(asset["url"], headers={"User-Agent": "DayShirube"})
    with urllib.request.urlopen(req, timeout=90) as src, dest.open("wb") as out:
        while chunk := src.read(1024 * 1024):
            digest.update(chunk)
            out.write(chunk)
    if digest.hexdigest() != asset["sha256"]:
        raise ValueError("Invalid voice component: " + name)
    if name.endswith(".whl"):
        with zipfile.ZipFile(dest) as package:
            package.extractall(stage / "packages")
        dest.unlink()


def _install():
    global _preparing, _failed
    try:
        ROOT.parent.mkdir(exist_ok=True, parents=True)
        with tempfile.TemporaryDirectory(dir=ROOT.parent) as temp:
            stage = Path(temp) / "voice"
            for name, asset in json.loads(ASSETS.read_bytes()).items():
                _fetch(name, asset, stage)
            with _launch(stage) as probe:
                try:
                    response = probe.communicate(b"", timeout=90)[0]
                except subprocess.TimeoutExpired:
                    probe.kill()
                    raise
                if probe.returncode or response.strip() != b"ready":
                    raise RuntimeError("Unable to start the local voice")
            (stage / "installed").touch()
            if not ready():
                if ROOT.exists():
                    ROOT.rename(Path(temp) / "incomplete")
                stage.rename(ROOT)
    except Exception:
        import logging
        logging.getLogger(__name__).exception("Failed to prepare local speech")
        _failed = True
    finally:
        _preparing = False


def prepare():
    global _preparing, _failed
    with _setup:
        if not ready() and not _preparing:
            _preparing, _failed = True, False
            threading.Thread(target=_install, daemon=True).start()
        return status()


def _launch(folder):
    return subprocess.Popen([sys.executable, "-ISB", __file__, str(folder)], cwd=folder,
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            creationflags=subprocess.CREATE_NO_WINDOW)


def _worker(folder):
    sys.path.insert(0, str(folder / "packages"))
    import numpy as np
    from supertonic import TTS
    tts = TTS(model="supertonic-3", model_dir=folder, auto_download=False,
              intra_op_num_threads=min(6, os.cpu_count() or 2), inter_op_num_threads=1)
    print("ready", flush=True)
    for line in sys.stdin.buffer:
        request = json.loads(line)
        style = tts.get_voice_style(request["voice"])
        audio, _ = tts.synthesize(text=request["text"], voice_style=style, speed=request["rate"], lang="ja")
        audio = audio.reshape(-1)
        if tts.sample_rate != 24000:
            audio = np.interp(np.arange(0, audio.size, tts.sample_rate / 24000), np.arange(audio.size), audio)
        pcm = (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()
        print(json.dumps({"pcm": base64.b64encode(pcm).decode("ascii")}), flush=True)


def _close():
    global _process
    p, _process = _process, None
    if p:
        if p.poll() is None:
            p.kill()
        p.wait()
        p.stdin.close()
        p.stdout.close()


def _expire():
    with _lock:
        if _idle is threading.current_thread():
            _close()


def stream(request, write):
    global _process, _idle
    with _lock:
        if _idle:
            _idle.cancel()
        try:
            if not _process or _process.poll() is not None:
                _close()
                _process = _launch(ROOT)
                if _read(_process) != b"ready":
                    raise OSError("Local speech did not start")
            if request:
                _process.stdin.write(json.dumps(request).encode() + b"\n")
                _process.stdin.flush()
                line = _read(_process)
                if not line:
                    raise OSError("Local speech stopped")
                write(line + b'\n{"done":true}\n')
            _idle = threading.Timer(300, _expire)
            _idle.daemon = True
            _idle.start()
        except Exception:
            _close()
            raise


def _read(proc):
    lines = queue.Queue()
    threading.Thread(target=lambda: lines.put(proc.stdout.readline(16 * 1024 * 1024)), daemon=True).start()
    try:
        return lines.get(timeout=120).strip()
    except queue.Empty:
        raise TimeoutError("Local speech timed out") from None


_warming = threading.Lock()


def _warmup():
    try:
        stream(None, None)
    except OSError:
        pass
    finally:
        _warming.release()


def warmup():
    if not ready():
        return False
    if _warming.acquire(blocking=False):
        threading.Thread(target=_warmup, daemon=True).start()
    return True


if __name__ == "__main__":
    _worker(Path(sys.argv[1]))
else:
    atexit.register(_close)
