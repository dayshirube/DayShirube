"""Tell who speaks when in a recording (sherpa-onnx, on this computer).

The screen sends the decoded sound of a recording in order, then asks for the turns.
The program and the two models are downloaded once, after the user agrees, and each file is
checked against the digest below. The sound never leaves the computer and is deleted afterwards.
"""
from __future__ import annotations

import hashlib
import os
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
import urllib.request
import wave
from pathlib import Path

VERSION = "2.0.4"
RELEASES = "https://github.com/k2-fsa/sherpa-onnx/releases/download"
ROOT = Path.home() / ".cache" / "dayshirube" / "speakers" / VERSION
TOOL = "sherpa-onnx-offline-speaker-diarization"
# (system, machine) -> build name, size, sha256. Apache-2.0
BUILDS = {
    ("Darwin", "arm64"): ("osx-arm64-shared-no-tts", 30081908, "3cc8adbcccd438e6246c830ad27dff1bae7606fe83353a0af513b4c920dda824"),
    ("Darwin", "x86_64"): ("osx-x64-shared-no-tts", 33829674, "d91a4de138514c454adc7f5c684358e1a8d32b6478ea0ac53529b3ff0e72598c"),
    ("Windows", "x86_64"): ("win-x64-shared-MT-Release-no-tts", 32427158, "156c0bc9d11c2e487988af145b1884e52b407930e4fbe5f0ff16fb65c7a639a8"),   # MT: needs no Visual C++ runtime
    ("Linux", "x86_64"): ("linux-x64-shared-no-tts", 41877951, "cfcec5d93bf52bd3d4653fe766a6cf6018ca2986563a4245617b9353c1eb1327"),
    ("Linux", "arm64"): ("linux-aarch64-shared-cpu", 43867763, "e17a7c8a8871863f7d6ea5521d33b1ac9700dbf5ee131772834fbe17a1eced4e"),
}
# pyannote segmentation 3.0 (MIT): where voices change
TURNS = (f"{RELEASES}/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2", 6958444,
         "24615ee884c897d9d2ba09bb4d30da6bb1b15e685065962db5b02e76e4996488")
# 3D-Speaker CAM++ (Apache-2.0): which voices are the same
VOICES = ("https://huggingface.co/csukuangfj/speaker-embedding-models/resolve/main/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx",
          28281165, "53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b")
THRESHOLD = 0.5   # the largest distance between two pieces of the same voice
RATE = 16000
HOURS_MAX = 8
PART_MAX = 400 * RATE * 2   # the screen sends about five minutes at a time
LINE = re.compile(r"^\s*(\d+(?:\.\d+)?)\s+--\s+(\d+(?:\.\d+)?)\s+speaker_(\d+)", re.M)

_LOCK = threading.Lock()
_PREP: dict = {}
_JOB: dict = {}


def _build() -> tuple[str, int, str] | None:
    machine = platform.machine().lower()
    return BUILDS.get((platform.system(), {"amd64": "x86_64", "aarch64": "arm64"}.get(machine, machine)))


def _files() -> dict[str, Path]:
    return {"tool": ROOT / "bin" / (TOOL + (".exe" if sys.platform == "win32" else "")), "turns": ROOT / "turns.onnx", "voices": ROOT / "voices.onnx"}


def status() -> dict:
    build = _build()
    size = sum(x[1] for x in (build, TURNS, VOICES)) if build else 0
    return {"ready": bool(build) and all(p.is_file() for p in _files().values()), "can_prepare": bool(build),
            "size_mb": round(size / 1e6), "prep": dict(_PREP)}


def _download(url: str, size: int, digest: str, dest: Path) -> None:
    seen = hashlib.sha256()
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "DayShirube"}), timeout=60) as r, dest.open("wb") as f:
        got = 0
        while chunk := r.read(1 << 18):
            got += len(chunk)
            if got > size:
                break
            seen.update(chunk)
            f.write(chunk)
            _PREP["done"] += len(chunk)
    if got != size or seen.hexdigest() != digest:
        raise ValueError("取り寄せたファイルが公開されているものと一致しません。もう一度お試しください")


def _pick(archive: Path, wanted: dict[str, Path]) -> None:
    """Copy single files out of an archive: name ending -> destination."""
    left = dict(wanted)
    with tarfile.open(archive, "r:bz2") as tf:
        for m in tf:
            end = next((e for e in left if m.isfile() and m.name.endswith(e)), None)
            if end is None:
                continue
            dest = left.pop(end)
            dest.parent.mkdir(parents=True, exist_ok=True)
            with tf.extractfile(m) as src, dest.open("wb") as out:
                shutil.copyfileobj(src, out)
    if left:
        raise ValueError("取り寄せたファイルの中身が想定と違います")


def _prepare() -> None:
    build = _build()
    ROOT.parent.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix=".new-", dir=ROOT.parent))
    try:
        name, size, digest = build
        _download(f"{RELEASES}/v{VERSION}/sherpa-onnx-v{VERSION}-{name}.tar.bz2", size, digest, work / "tool.tar.bz2")
        new = work / "ready"
        exe = _files()["tool"].name
        runtime = {"Darwin": "lib/libonnxruntime.dylib", "Linux": "lib/libonnxruntime.so", "Windows": "bin/onnxruntime.dll"}[platform.system()]
        _pick(work / "tool.tar.bz2", {f"/bin/{exe}": new / "bin" / exe, f"/{runtime}": new / runtime})
        (new / "bin" / exe).chmod(0o755)
        _download(*TURNS, work / "turns.tar.bz2")
        _pick(work / "turns.tar.bz2", {"/model.int8.onnx": new / "turns.onnx", "/LICENSE": new / "turns.LICENSE.txt"})
        _download(*VOICES, new / "voices.onnx")
        shutil.rmtree(ROOT, ignore_errors=True)
        new.rename(ROOT)
        _PREP.update(step="done")
    except Exception as ex:
        _PREP.update(step="error", error=str(ex))
    finally:
        shutil.rmtree(work, ignore_errors=True)
        _PREP["running"] = False


def prepare() -> dict:
    with _LOCK:
        if not _build():
            raise ValueError("この PC では話している人を分けられません")
        if not status()["ready"] and not _PREP.get("running"):
            _PREP.clear()
            _PREP.update(running=True, step="download", done=0, total=sum(x[1] for x in (_build(), TURNS, VOICES)))
            threading.Thread(target=_prepare, daemon=True).start()
    return status()


# ---------- one recording at a time: open -> sound parts -> find -> poll ----------

def _drop(job: dict) -> None:
    proc = job.get("proc")
    if proc and proc.poll() is None:
        proc.kill()
    if job.get("dir"):
        shutil.rmtree(job["dir"], ignore_errors=True)


def _swap(job: dict) -> None:
    """Every recording has its own object, so a late thread cannot write into the next one."""
    global _JOB
    _JOB = job


def open_job() -> dict:
    if not status()["ready"]:
        raise ValueError("話している人を分ける準備ができていません")
    with _LOCK:
        old = _JOB
        folder = Path(tempfile.mkdtemp(prefix="dayshirube-speakers-"))
        _swap({"id": folder.name, "dir": folder, "size": 0, "state": "open"})
        if old:
            old["state"] = "closed"
            _drop(old)
        for left in folder.parent.glob("dayshirube-speakers-*"):   # sound left behind when the app was stopped
            if left != folder:
                shutil.rmtree(left, ignore_errors=True)
        return {"job": folder.name}


def _job(jid: str) -> dict:
    if not jid or _JOB.get("id") != jid:
        raise ValueError("この録音の処理は終わっています")
    return _JOB


def add(jid: str, pcm: bytes) -> dict:
    """16 kHz mono 16-bit samples, in order."""
    with _LOCK:
        job = _job(jid)
        if job["state"] != "open" or len(pcm) % 2 or job["size"] + len(pcm) > HOURS_MAX * 3600 * RATE * 2:
            raise ValueError("録音が長すぎるか、音声の形が違います")
        with (job["dir"] / "sound.pcm").open("ab") as f:
            f.write(pcm)
        job["size"] += len(pcm)
        return {"seconds": job["size"] / 2 / RATE}


def _find(job: dict) -> None:
    try:
        raw, sound = job["dir"] / "sound.pcm", job["dir"] / "sound.wav"
        with wave.open(str(sound), "wb") as w, raw.open("rb") as src:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(RATE)
            while chunk := src.read(1 << 20):
                w.writeframesraw(chunk)
        raw.unlink()
        files, threads = _files(), max(1, min(4, (os.cpu_count() or 2) // 2))
        out = job["dir"] / "turns.txt"
        with out.open("wb") as f:
            with _LOCK:
                if _JOB is not job or job.get("state") != "finding":
                    return
                job["proc"] = subprocess.Popen(
                    [str(files["tool"]), f"--segmentation.pyannote-model={files['turns']}", f"--embedding.model={files['voices']}",
                     f"--clustering.cluster-threshold={THRESHOLD}", f"--segmentation.num-threads={threads}", f"--embedding.num-threads={threads}", str(sound)],
                    stdin=subprocess.DEVNULL, stdout=f, stderr=subprocess.STDOUT, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            code = job["proc"].wait()
        if code:
            raise ValueError("話している人を分けられませんでした")
        job["turns"] = turns(out.read_text(encoding="utf-8", errors="replace"))
        job["state"] = "done"
    except Exception as ex:
        job["error"] = str(ex)
        job["state"] = "error"
    finally:
        shutil.rmtree(job["dir"], ignore_errors=True)


def turns(text: str) -> list[list]:
    """[[start, end, speaker]], with speakers numbered from 1 in the order they first speak."""
    order: dict[str, int] = {}
    rows = sorted((float(a), float(b), who) for a, b, who in LINE.findall(text))
    return [[a, b, order.setdefault(who, len(order) + 1)] for a, b, who in rows]


def find(jid: str) -> dict:
    with _LOCK:
        job = _job(jid)
        if job["state"] != "open" or not job["size"]:
            raise ValueError("音声が届いていません")
        job["state"] = "finding"
        threading.Thread(target=_find, args=(job,), daemon=True).start()
    return {"state": "finding"}


def poll(jid: str) -> dict:
    job = _job(jid)
    return {k: job[k] for k in ("state", "turns", "error") if k in job}


def close(jid: str) -> dict:
    with _LOCK:
        if _JOB.get("id") == jid:
            job = _JOB
            job["state"] = "closed"
            _swap({})
            _drop(job)
    return {"state": "closed"}


def handle(req: dict) -> dict:
    """POST /api/voice/speakers {action: status|prepare|open|find|poll|close, job}"""
    action, jid = req.get("action"), str(req.get("job") or "")
    if action in ("find", "poll", "close"):
        return {"find": find, "poll": poll, "close": close}[action](jid)
    return {"prepare": prepare, "open": open_job}.get(action, status)()
