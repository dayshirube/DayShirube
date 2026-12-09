"""音声入力の文字起こし（Whisper を PC の中で動かす。音声は外に出さない）。

  画面のマイク → 話し終えたら 16kHz・モノラルの WAV を POST /api/voice/transcribe → whisper.cpp（whisper-cli）で文字に。
  準備（POST /api/voice {action: "prepare"}）: whisper-cli が無ければ Homebrew で入れ（Mac）、モデルを1回だけ取り寄せる。

- エンジン: whisper.cpp（MIT）。Mac は `brew install whisper-cpp`（Apple の GPU で動く）。Windows・Linux は whisper-cli を PATH に置けば使える。
- モデル: large-v3-turbo の量子化版（約 570MB。MIT）。Hugging Face の whisper.cpp の公式リポジトリから HTTPS で取り、
  応答の X-Linked-Etag（ファイルの sha256）と照らし合わせる。置き場は ~/.cache/dayshirube/whisper/（ワークスペースの外。全員で共有）。
- 専門用語・人名に強くするため、タスク・大枠・人の名前を「前置き（prompt）」として渡す。句読点つきの文も添えて、句読点を付けさせる。
- 無音のときに Whisper が作りがちな決まり文句（「ご視聴ありがとうございました」など）は捨てる。
"""
from __future__ import annotations

import hashlib
import os
import platform
import re
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

MODEL_NAME = "ggml-large-v3-turbo-q5_0.bin"
MODEL_URL = f"https://huggingface.co/ggerganov/whisper.cpp/resolve/main/{MODEL_NAME}"
MODEL_DIR = Path.home() / ".cache" / "dayshirube" / "whisper"
WAV_MAX = 25 * 1024 * 1024        # 16kHz・16bit・モノラルで約13分
PROMPT_MAX = 600                  # 前置きの文字数（Whisper は前置きを約220トークンまでしか見ない）
LANGS = {"ja": "ja", "en": "en"}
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


def build_prompt(lang: str, words: list[str]) -> str:
    """前置き: 句読点つきの文 ＋ 出てきそうな言葉（タスク・大枠・人の名前）"""
    head = "はい、今日の予定を確認します。よろしくお願いします。" if lang == "ja" else "Okay, let's check today's plan."
    seen, out, n = set(), [], len(head)
    for w in words:
        w = re.sub(r"\s+", " ", str(w or "")).strip()[:40]
        if not w or w in seen:
            continue
        if n + len(w) + 1 > PROMPT_MAX:
            break
        seen.add(w)
        out.append(w)
        n += len(w) + 1
    return head + ("、".join(out) + "。" if out and lang == "ja" else ", ".join(out) + "." if out else "")


def clean(text: str) -> str:
    lines = [ln.strip() for ln in text.splitlines()]
    lines = [ln for ln in lines if ln and not NOISE.match(ln)]
    lines = [FILLER.sub("", ln) for ln in lines]
    s = "".join(lines) if any(re.search(r"[぀-ヿ一-鿿]", ln) for ln in lines) else " ".join(lines)
    return s.strip()


def transcribe(wav: bytes, lang: str = "ja", words: list[str] | None = None) -> dict:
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
    with tempfile.TemporaryDirectory(prefix="ds-voice-") as d:
        f = Path(d) / "in.wav"
        f.write_bytes(wav)
        cmd = [exe, "-m", str(model_path()), "-f", str(f), "-l", lang, "-t", threads, "-nt", "-np",
               "--prompt", build_prompt(lang, words or [])]
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
    if p.returncode != 0:
        raise ValueError("文字にできませんでした: " + (p.stderr or "").strip()[-300:])
    return {"text": clean(p.stdout), "sec": round(time.time() - t0, 2)}
