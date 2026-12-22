"""Transcribe chat dictation locally with whisper.cpp.

Warm the model when recording starts, then decode each 16 kHz mono WAV
segment with a prompt that includes workspace vocabulary. Reuse a local
whisper-server when available and fall back to whisper-cli.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import platform
import re
import shutil
import signal
import socket
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
import uuid
import wave
from collections.abc import Callable
from pathlib import Path

MODEL_NAME = "ggml-large-v3-turbo-q5_0.bin"
MODEL_URL = f"https://huggingface.co/ggerganov/whisper.cpp/resolve/main/{MODEL_NAME}"
MODEL_DIR = Path.home() / ".cache" / "dayshirube" / "whisper"
WAV_MAX = 25 * 1024 * 1024        # 16kHz・16bit・モノラルで約13分
PROMPT_MAX = 360
LANGS = {code: code for code in ("ja", "en", "zh", "ko", "vi", "es", "pt", "de", "fr")}
# 無音・雑音だけのときに出やすい決まり文句（これだけの結果は捨てる）
NOISE = re.compile(r"^[\s。、.!！?？]*(ご視聴ありがとうございました|ご清聴ありがとうございました|チャンネル登録(をお願いします|よろしくお願いします)?|おやすみなさい|"
                   r"thank you( so much)? for watching|thanks for watching|字幕.*|\[.*\]|\(.*\)|（.*）|♪+)[\s。、.!！?？]*$", re.I)

# 言いよどみ（「えーと、」「あのー、」など。区切りの読点ごと消す。ただの「あの」は意味があることがあるので残す）
FILLER = re.compile(r"(?:(?<=^)|(?<=[、。！？\s]))(?:えーっと|えーと|えっと|えー+|あのー+|うーん|んー+|まあ+ー)[、,]?\s*")

_PREP = {"running": False, "step": "", "done": 0, "total": 0, "error": ""}
_LOCK = threading.Lock()


def model_path() -> Path:
    return MODEL_DIR / MODEL_NAME


def cli() -> str | None:
    """whisper-cli の場所（PATH に無くても Homebrew の置き場を見る。serve は PATH が短いことがある）"""
    for name in ("whisper-cli", "whisper-cpp"):
        p = shutil.which(name)
        if p:
            return p
    for d in ("/opt/homebrew/bin", "/usr/local/bin"):
        p = Path(d) / "whisper-cli"
        if p.exists():
            return str(p)
    return None


def brew() -> str | None:
    p = shutil.which("brew")
    if p:
        return p
    for d in ("/opt/homebrew/bin/brew", "/usr/local/bin/brew"):
        if Path(d).exists():
            return d
    return None


def status() -> dict:
    has_cli, has_model = bool(cli()), model_path().exists()
    can = has_cli or (platform.system() == "Darwin" and bool(brew()))
    return {"ready": has_cli and has_model, "cli": has_cli, "model": has_model, "can_prepare": can,
            "size_mb": 574, "prep": dict(_PREP)}


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


def _expected_sha256(url: str) -> str:
    """Hugging Face の最初の応答（転送の前）の X-Linked-Etag がファイルの sha256。転送先の ETag は別の値なので使わない"""
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "DayShirube"})
    try:
        h = urllib.request.build_opener(_NoRedirect).open(req, timeout=30).headers
    except urllib.error.HTTPError as ex:   # 302 はここに来る
        h = ex.headers
    want = (h.get("X-Linked-Etag") or "").strip('"W/ ')
    if not re.fullmatch(r"[0-9a-f]{64}", want):
        raise ValueError("モデルの照合値を取れませんでした（あとでもう一度準備してください）")
    return want


def _download(url: str, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_suffix(dest.suffix + ".part")
    want = _expected_sha256(url)
    req = urllib.request.Request(url, headers={"User-Agent": "DayShirube"})
    with urllib.request.urlopen(req, timeout=60) as r:
        _PREP["total"] = int(r.headers.get("Content-Length") or 0)
        _PREP["done"] = 0
        h = hashlib.sha256()
        with open(part, "wb") as f:
            while True:
                b = r.read(1 << 20)
                if not b:
                    break
                f.write(b)
                h.update(b)
                _PREP["done"] += len(b)
    if h.hexdigest() != want:
        part.unlink(missing_ok=True)
        raise ValueError("モデルのファイルが壊れています（もう一度準備してください）")
    os.replace(part, dest)


def _prepare() -> None:
    try:
        if not cli():
            b = brew()
            if platform.system() != "Darwin" or not b:
                raise ValueError("whisper.cpp（whisper-cli）を入れてください")
            _PREP["step"] = "install"
            env = {**os.environ, "HOMEBREW_NO_AUTO_UPDATE": "1", "HOMEBREW_NO_ANALYTICS": "1", "HOMEBREW_NO_ENV_HINTS": "1"}
            p = subprocess.run([b, "install", "whisper-cpp"], capture_output=True, text=True, timeout=1800, env=env)
            if p.returncode != 0 or not cli():
                raise ValueError("whisper.cpp を入れられませんでした: " + (p.stderr or p.stdout).strip()[-300:])
        if not model_path().exists():
            _PREP["step"] = "model"
            _download(MODEL_URL, model_path())
        _PREP["step"] = "done"
    except Exception as ex:   # 画面に出す
        _PREP["error"] = str(ex)
        _PREP["step"] = "error"
    finally:
        _PREP["running"] = False


def prepare() -> dict:
    """部品とモデルを裏で用意する（進み具合は status() の prep）"""
    with _LOCK:
        if not _PREP["running"] and not status()["ready"]:
            _PREP.update(running=True, step="start", done=0, total=0, error="")
            threading.Thread(target=_prepare, daemon=True).start()
    return status()


def _compact_text(text: str) -> str:
    return re.sub(r"[\W_]+", "", text.casefold())


# Fold kana for matching only. One-to-one translation keeps original offsets intact.
_TO_HIRAGANA = {c: c - 0x60 for c in range(ord("ァ"), ord("ヶ") + 1)}
_KANA_LOOP = re.compile(r"([ぁ-ゖ][ゃゅょぁぃぅぇぉゎ]?)(?:[、,\s]*\1){5,}")


def _trim_kana_loops(text: str) -> str:
    """Keep one mora in context, but ignore segments made entirely of a loop."""
    folded = text.translate(_TO_HIRAGANA)
    if not _KANA_LOOP.search(folded):
        return text
    if not _compact_text(_KANA_LOOP.sub("", folded).replace("ー", "")):
        return ""
    pieces = []
    start = 0
    for match in _KANA_LOOP.finditer(folded):
        pieces.append(text[start:match.end(1)])
        start = match.end()
    pieces.append(text[start:])
    return "".join(pieces)


def _has_repetition(text: str) -> bool:
    return bool(_KANA_LOOP.search(text.translate(_TO_HIRAGANA))
                or re.search(r"(.{3,60}?)\1{2,}", _compact_text(text)))


def build_prompt(lang: str, words: list[str], prev: str = "") -> str:
    """Keep the highest-priority words nearest the end of Whisper's bounded context."""
    prev = re.sub(r"\s+", " ", (prev or "").replace("\x00", "")).strip()[-80:]
    if _has_repetition(prev):
        prev = ""
    head = "今日の予定を確認します。" if lang == "ja" else "Let's check today's plan."
    head = {"zh": "查看今天的安排。", "ko": "오늘 일정을 확인합니다.", "vi": "Xem lịch hôm nay.",
            "es": "Veamos el plan de hoy.", "pt": "Vamos ver o plano de hoje.",
            "de": "Sehen wir uns den heutigen Plan an.", "fr": "Voyons le programme du jour."}.get(lang, head)
    separator, period = ("、", "。") if lang == "ja" else (", ", ".")
    seen, out, n = set(), [], len(head) + len(prev) + 2
    for w in words:
        w = re.sub(r"\s+", " ", str(w or "").replace("\x00", "")).strip()[:40]
        key = w.casefold()
        if not w or key in seen:
            continue
        cost = len(w) + len(separator)
        if n + cost > PROMPT_MAX:
            continue
        seen.add(key)
        out.append(w)
        n += cost
    terms = separator.join(reversed(out)) + period if out else ""
    return " ".join(part for part in (head, terms, prev) if part)


def clean(text: str) -> str:
    lines = [ln.strip() for ln in text.splitlines()]
    lines = [ln for ln in lines if ln and not NOISE.match(ln)]
    lines = [FILLER.sub("", ln) for ln in lines]
    s = "".join(lines) if any(re.search(r"[぀-ヿ一-鿿]", ln) for ln in lines) else " ".join(lines)
    return s.strip()


CONVERSATION_CTX = 600
THANKS_ENDING = re.compile(r"(?:^|(?<=[。.!！?？]))\s*ありがとうございました[。.!！?？\s]*$")


def _recognize(decode: Callable[[str, int], str], prompt: str, audio_ctx: int, prev: str) -> str:
    text = clean(decode(prompt, audio_ctx))
    if not (prompt or audio_ctx):
        return _trim_kana_loops(text)
    compact = _compact_text(text)
    echoes_previous = len(compact) >= 8 and _compact_text(prev).endswith(compact)
    # Short windows can echo a whole question twice. Verify against the
    # original audio rather than deleting a potentially intentional repeat.
    half = len(compact) // 2
    doubled = audio_ctx == CONVERSATION_CTX and half >= 4 and compact[:half] == compact[half:]
    thanks = THANKS_ENDING.search(text)
    if _has_repetition(text) or echoes_previous or doubled or thanks:
        retry = _trim_kana_loops(clean(decode("", 0)))
        if thanks and not retry and not echoes_previous:
            return _trim_kana_loops(text[:thanks.start()].rstrip())
        if not retry and not echoes_previous and _KANA_LOOP.search(text.translate(_TO_HIRAGANA)):
            return _trim_kana_loops(text)
        return retry
    return text


# ---------- 常駐の whisper-server（モデルを読み込んだまま待つ。話の区切りごとに速く返せる） ----------
SERVER_STATE = MODEL_DIR / "server.json"   # {pid, port}。serve が起動し直しても同じものを使い回す
SERVER_IDLE = 15 * 60                      # 使わないまま15分たったら止める（メモリ約1GB を返す）
_SRV = {"last": 0.0}
_SRV_LOCK = threading.Lock()


def _server_bin() -> str | None:
    c = cli()
    p = Path(c).with_name("whisper-server") if c else None
    return str(p) if p and p.exists() else shutil.which("whisper-server")


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except (OSError, ValueError):
        return False


def _ping(port: int) -> bool:
    try:
        urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=1).close()
        return True
    except urllib.error.HTTPError:
        return True
    except OSError:
        return False


def _server_port() -> int | None:
    """動いている whisper-server のポート。無ければ起動する（起動に失敗したら None。whisper-cli で続ける）"""
    with _SRV_LOCK:
        try:
            st = json.loads(SERVER_STATE.read_text())
            if _alive(int(st["pid"])) and _ping(int(st["port"])):
                _watch(int(st["pid"]))   # serve が起動し直したあとも、使わなくなったら止める
                return int(st["port"])
        except (OSError, ValueError, KeyError, TypeError):
            pass
        if time.monotonic() < _SRV.get("retry_at", 0):
            return None
        exe = _server_bin()
        if not exe:
            return None
        with socket.socket() as so:
            so.bind(("127.0.0.1", 0))
            port = so.getsockname()[1]
        pub = MODEL_DIR / "public"   # 空のフォルダ（whisper-server の静的ファイルの置き場。何も見せない）
        pub.mkdir(parents=True, exist_ok=True)
        threads = str(max(2, min(8, (os.cpu_count() or 4) - 1)))
        proc = subprocess.Popen([exe, "-m", str(model_path()), "-l", "ja", "-t", threads, "--host", "127.0.0.1", "--port", str(port), "--public", str(pub)],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        for _ in range(120):
            if proc.poll() is not None:
                _SRV["retry_at"] = time.monotonic() + 30
                return None
            if _ping(port):
                SERVER_STATE.write_text(json.dumps({"pid": proc.pid, "port": port}))
                _watch(proc.pid)
                return port
            time.sleep(0.25)
        proc.kill()
        _SRV["retry_at"] = time.monotonic() + 30
        return None


def _watch(pid: int) -> None:
    if _SRV.get("watch") != pid:
        _SRV["watch"] = pid
        threading.Thread(target=_idle_watch, args=(pid,), daemon=True).start()


def _idle_watch(pid: int) -> None:
    while _alive(pid) and _SRV.get("watch") == pid:
        time.sleep(30)
        if _SRV["last"] and time.time() - _SRV["last"] > SERVER_IDLE:
            stop_server()
            return


def stop_server() -> None:
    try:
        st = json.loads(SERVER_STATE.read_text())
        os.kill(int(st["pid"]), signal.SIGTERM)
    except (OSError, ValueError, KeyError, TypeError):
        pass
    SERVER_STATE.unlink(missing_ok=True)


def _audio_context(wav: bytes, *, conversation: bool = False) -> int:
    """Avoid encoding excessive padding for short conversational turns."""
    try:
        with wave.open(io.BytesIO(wav), "rb") as audio:
            if audio.getframerate() != 16000:
                return 0
            frames = audio.getnframes()
            if conversation and 16000 <= frames <= 64000:
                return CONVERSATION_CTX
            if 48000 < frames <= 160000:
                return 1000
    except (EOFError, wave.Error):
        pass
    return 0  # Use Whisper's full window for longer audio and other formats.


def _via_server(port: int, wav: bytes, lang: str, prompt: str, audio_ctx: int = 0, *, speculative: bool = False) -> str:
    b = "----ds" + uuid.uuid4().hex
    parts = []
    fields = {"response_format": "json", "temperature": "0", "language": lang,
              "prompt": prompt, "audio_ctx": str(audio_ctx)}
    if speculative:
        # Skip temperature fallback on partial words. Final segments keep the server defaults.
        fields["temperature_inc"] = "0"
    for k, v in fields.items():
        parts.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    parts.append(f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="in.wav"\r\nContent-Type: audio/wav\r\n\r\n'.encode() + wav + b"\r\n")
    parts.append(f"--{b}--\r\n".encode())
    req = urllib.request.Request(f"http://127.0.0.1:{port}/inference", data=b"".join(parts), method="POST",
                                 headers={"Content-Type": f"multipart/form-data; boundary={b}"})
    with urllib.request.urlopen(req, timeout=300) as r:
        j = json.loads(r.read().decode("utf-8"))
    if "error" in j:
        raise ValueError(str(j["error"]))
    return str(j.get("text") or "")


def warmup() -> int | None:
    """Start or reuse the local server before any audio arrives."""
    if not model_path().is_file():
        return None
    _SRV["last"] = time.time()
    try:
        return _server_port()
    except OSError:
        return None


def preview(wav: bytes, lang: str) -> dict:
    """Best effort only. Never start a CLI job or retry a speculative decode."""
    if len(wav) > 7 * 32000 or wav[:4] != b"RIFF" or wav[8:12] != b"WAVE":
        raise ValueError("Invalid preview audio")
    port = warmup()
    if not port:
        return {"text": ""}
    text = clean(_via_server(port, wav, LANGS.get(lang[:2], "auto"), "", 400, speculative=True))
    return {"text": "" if _has_repetition(text) else text}


def transcribe(wav: bytes, lang: str = "ja", words: list[str] | None = None, prev: str = "",
               *, conversation: bool = False) -> dict:
    """prev: 直前に書き起こした文の終わり（話の区切りごとに送るとき、続きとして聞き取らせる）"""
    if not wav or len(wav) > WAV_MAX:
        raise ValueError("音声が空か、長すぎます")
    if wav[:4] != b"RIFF" or wav[8:12] != b"WAVE":
        raise ValueError("WAV ではありません")
    exe = cli()
    if not exe or not model_path().exists():
        raise ValueError("音声入力の準備ができていません")
    lang = LANGS.get((lang or "ja")[:2], "auto")
    threads = str(max(2, min(8, (os.cpu_count() or 4) - 1)))
    t0 = time.time()
    prompt = build_prompt(lang, words or [], prev)
    audio_ctx = _audio_context(wav, conversation=conversation and lang == "ja")
    port = warmup()
    if port:
        try:
            def decode_server(hint: str, context: int) -> str:
                return _via_server(port, wav, lang, hint, context)

            return {"text": _recognize(decode_server, prompt, audio_ctx, prev), "sec": round(time.time() - t0, 2)}
        except (OSError, ValueError):   # 常駐が落ちていたら、1回だけの起動で続ける
            SERVER_STATE.unlink(missing_ok=True)
    with tempfile.TemporaryDirectory(prefix="ds-voice-") as d:
        f = Path(d) / "in.wav"
        f.write_bytes(wav)

        def decode_cli(hint: str, context: int) -> str:
            cmd = [exe, "-m", str(model_path()), "-f", str(f), "-l", lang, "-t", threads, "-nt", "-np",
                   "-ac", str(context), "--prompt", hint]
            p = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
            if p.returncode != 0:
                raise ValueError("文字にできませんでした: " + (p.stderr or "").strip()[-300:])
            return p.stdout

        text = _recognize(decode_cli, prompt, audio_ctx, prev)
    return {"text": text, "sec": round(time.time() - t0, 2)}
