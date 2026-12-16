"""macOS の通知を出す。Mac 以外では何もしない。

    import macnotify
    macnotify.show("20:00 Bridge の通知を直す", "BRIDGE-3 · 動かして確かめる", url="http://localhost:8765/#/today")

DayShirube 名義の通知アプリを優先する。無ければ terminal-notifier、次に
AppleScript を使う。音は通知に指定し、別プロセスで再生しない。
"""
from __future__ import annotations

import shutil
import subprocess
import sys
import threading
from functools import lru_cache
from pathlib import Path
from tempfile import TemporaryDirectory

import macnotify_app

OSASCRIPT = "/usr/bin/osascript"
# 引数で渡す（文面をスクリプトに埋め込まない。引用符や改行が入っても壊れない）
SCRIPT = ["-e", "on run argv", "-e",
          'display notification (item 2 of argv) with title (item 1 of argv) sound name (item 3 of argv)', "-e", "end run"]
SOUND = "Glass"
SOUND_DIR = Path("/System/Library/Sounds")
SOUND_NAMES = ("Basso", "Blow", "Bottle", "Frog", "Funk", "Glass", "Hero", "Morse",
               "Ping", "Pop", "Purr", "Sosumi", "Submarine", "Tink")
TN_DIRS = ("/opt/homebrew/bin", "/usr/local/bin")   # serve を launchd から起こすと PATH に入っていないことがある


_tn = {"at": 0.0, "path": None}   # 使えるかの見立ての控え（10分）


def available_sounds() -> list[str]:
    return [name for name in SOUND_NAMES if (SOUND_DIR / f"{name}.aiff").is_file()]


def resolve_sound(name: object) -> str:
    if name in SOUND_NAMES and (SOUND_DIR / f"{name}.aiff").is_file():
        return str(name)
    return SOUND


@lru_cache(maxsize=len(SOUND_NAMES))
def preview_sound(name: str) -> bytes:
    """ブラウザで試聴できる WAV に、指定した標準音を変換する。"""
    sound = next((SOUND_DIR / f"{tone}.aiff" for tone in SOUND_NAMES if tone == name), None)
    if not available() or sound is None or not sound.is_file():
        raise FileNotFoundError
    with TemporaryDirectory(prefix="dayshirube-sound-") as folder:
        preview = Path(folder) / "preview.wav"
        subprocess.run(["/usr/bin/afconvert", "-f", "WAVE", "-d", "LEI16", str(sound), str(preview)],
                       check=True, capture_output=True, timeout=5)
        return preview.read_bytes()


def _terminal_notifier() -> str | None:
    """使える terminal-notifier の場所。入っていても、macOS が通知を許可していなければ None
    （Homebrew 版は署名が仮のもので、macOS が許可を聞くこと自体を断ることがある。`-diagnose` が 0 で終わるときだけ使う）"""
    import time
    if time.monotonic() - _tn["at"] < 600 and _tn["at"]:
        return _tn["path"]
    p = shutil.which("terminal-notifier") or next((str(Path(d) / "terminal-notifier") for d in TN_DIRS if (Path(d) / "terminal-notifier").exists()), None)
    if p:
        try:
            ok = subprocess.run([p, "-diagnose"], stdin=subprocess.DEVNULL, capture_output=True, timeout=15).returncode == 0
        except (OSError, subprocess.SubprocessError):
            ok = False
        p = p if ok else None
    _tn.update(at=time.monotonic(), path=p)
    return p


@lru_cache(maxsize=1)
def _native_app() -> Path | None:
    python = Path(sys.executable)
    contents = next((p for p in python.parents if p.name == "Contents" and p.parent.suffix == ".app"), None)
    app = contents / "Helpers" / macnotify_app.APP_NAME if contents else None
    if not app or not (app / macnotify_app.EXECUTABLE).is_file():
        try:
            # Command Line Tools の入っていないソース版では従来の経路を使う。
            subprocess.run(["/usr/bin/xcode-select", "-p"], check=True, capture_output=True, timeout=5)
            app = macnotify_app.prepare(Path.home() / "Library/Caches/DayShirube/notifications")
        except (OSError, subprocess.SubprocessError):
            return None
    try:
        subprocess.run([macnotify_app.LSREGISTER, "-f", str(app)], check=True, capture_output=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return None
    return app


def available() -> bool:
    return sys.platform == "darwin" and Path(OSASCRIPT).exists()


def opens_url() -> bool:
    """初回の組み立て・登録が済んでいる経路でクリックを扱えるか。"""
    if sys.platform != "darwin":
        return False
    native_ready = _native_app.cache_info().currsize and _native_app()
    return bool(native_ready or _terminal_notifier())


def command(title: str, body: str = "", url: str | None = None, tag: str | None = None,
            sound: bool = False, *, sound_name: str = SOUND) -> list[str] | None:
    """通知を出すコマンド（出せない環境なら None）。試験用に分けてある"""
    if not available():
        return None
    lines = [x.strip() for x in (body or "").split("\n") if x.strip()][:2]
    selected_sound = resolve_sound(sound_name) if sound else ""
    app = _native_app()
    if app:
        return [str(app / macnotify_app.EXECUTABLE), "--notify", title, "\n".join(lines),
                url or "", tag or "", selected_sound]
    return _fallback_command(title, lines, url, tag, selected_sound)


def _fallback_command(title: str, lines: list[str], url: str | None, tag: str | None,
                      selected_sound: str) -> list[str]:
    tn = _terminal_notifier()
    if tn:
        # 先頭が - や [ の文面を、オプションと取り違えないように \ を付ける（terminal-notifier の決まり）
        esc = lambda t: "\\" + t if t[:1] in "-[(<" else t
        cmd = [tn, "-title", esc(title), "-message", esc("\n".join(lines) or " ")]
        if url:
            cmd += ["-open", url]
        if tag:
            cmd += ["-group", tag[:60]]
        if selected_sound:
            cmd += ["-sound", selected_sound]
        return cmd
    return _osascript(title, "\n".join(lines), selected_sound)


def _osascript(title: str, body: str, selected_sound: str) -> list[str]:
    lines = [x.strip() for x in (body or "").split("\n") if x.strip()][:2]
    return [OSASCRIPT, *SCRIPT, "--", title, "\n".join(lines) or " ", selected_sound]


def _run(cmd: list[str]) -> subprocess.CompletedProcess | None:
    try:
        return subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.SubprocessError):
        return None


def _deliver(title: str, body: str, url: str | None, tag: str | None, sound: bool, sound_name: str) -> bool:
    cmd = command(title, body, url, tag, sound, sound_name=sound_name)
    if not cmd:
        return False
    result = _run(cmd)
    if cmd[0] == OSASCRIPT:
        # 通知センターに接続できなかったときも osascript が 0 を返すことがある。
        return bool(result and result.returncode == 0 and not result.stderr.strip())
    if result and result.returncode == 0 and "Timed out" not in (result.stdout + result.stderr):
        return True
    # 既存の terminal-notifier が送信できなかった場合を救済する。
    if Path(cmd[0]).name != "terminal-notifier" or not Path(OSASCRIPT).exists():
        return False
    selected_sound = resolve_sound(sound_name) if sound else ""
    result = _run(_osascript(title, body, selected_sound))
    return bool(result and result.returncode == 0 and not result.stderr.strip())


def show(title: str, body: str = "", url: str | None = None, tag: str | None = None, sound: bool = False,
         *, sound_name: str = SOUND, wait: bool = False) -> bool:
    """通知を出す。wait では送信コマンドの結果を返す。"""
    if not available():
        return False
    args = (title, body, url, tag, sound, sound_name)
    if wait:
        return _deliver(*args)
    threading.Thread(target=_deliver, args=args).start()
    return True
