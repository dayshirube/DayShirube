"""編集モード（tasks.py serve）の自動再起動。

本体の Python（tools/*.py・tools/parts/*.py）が変わったら、serve が自分で起動し直す。
Claude や手でコードを直したあと、画面をリロードするだけで新しいコードになる（Mac でも WSL でも。
systemd の `systemctl --user restart bridge-serve` や Bridge.command の開き直しが要らない）。

安全のため:
  - 書きかけで起動し直さないよう、最後の変更から SETTLE 秒たってから。
  - 新しいコードで `tasks.py where` が通るか、別のプロセスで先に試す。通らなければ今のまま動かし続ける
    （エラーは serve のログに出す。直して保存すれば、また試す）。
    A failure can be temporary (a slow disk, a half-finished update), so the same code is also tried again later.
  - The watcher never stops: an error while checking is logged and the next check runs as usual.
  - Changes are compared with the files as they were before this process read them (mark), so an update that lands
    while the server is starting is not missed.
  - チャットの返事の途中など、止めると困る処理があるあいだは待つ（busy）。待っているあいだは画面の上に知らせ
    （/api/health の reload・server-update.js）、「今すぐ切り替える」（force）で待たずに起動し直せる。
  - 環境変数 BRIDGE_AUTORELOAD=0 で切れる。

起動し直しは os.execv（同じプロセス ID・同じ引数・同じ環境変数・同じフォルダ）。待ち受けのソケットは
引き継がれない（Python の既定）ので、新しいプロセスが同じポートで待ち受け直す。
Under a parent that waits for this process (launchd, or first_run.py for the Windows app) restart() exits with
RESTART_EXIT instead, and the parent starts a new one.
"""
from __future__ import annotations

import os
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Callable

INTERVAL = 2.0   # 何秒ごとに見るか
SETTLE = 3.0     # 最後の変更から何秒待つか
RETRY = 30.0     # seconds before trying unchanged code again after a failure; doubles up to RETRY_MAX
RETRY_MAX = 600.0
RESTART_EXIT = 75   # "start me again" for the parent process (os.EX_TEMPFAIL, which Windows does not define)

# 画面に知らせる今の状態（/api/health の reload）。新しいコードがあるのに起動し直せていないあいだ pending
_IDLE = {"pending": False, "since": None, "waiting": False, "error": False}
STATE = _IDLE.copy()
STARTED = time.time_ns()
FORCE = threading.Event()   # 画面の「今すぐ切り替える」: 進行中のチャットを待たずに起動し直す
RESTARTING = threading.Event()
_LOADED: dict[str, float] | None = None   # the files as they were before this process read them


def state() -> dict:
    return {**STATE, "started": str(STARTED)}


def force() -> None:
    FORCE.set()


def holding() -> bool:
    """Whether queued chat requests should wait for the new process.

    Only while a restart is about to happen. When it is waiting for a running chat (which can take hours) or the
    new code does not load, requests start on the current process, just like messages the user sends directly.
    """
    return FORCE.is_set() or (STATE["pending"] and not STATE["waiting"] and not STATE["error"])


def enabled() -> bool:
    return os.environ.get("BRIDGE_AUTORELOAD", "1") not in ("0", "false", "no", "off")


def snapshot(tools: Path) -> dict[str, float]:
    out = {}
    for d in (tools, tools / "parts", *sorted((tools.parent / "packs").glob("*"))):   # パックの server.py も
        for f in d.glob("*.py"):
            try:
                out[str(f)] = f.stat().st_mtime
            except OSError:
                pass
    return out


def mark(tools: Path) -> None:
    """Remember the files before they are loaded. tasks.py calls this first when it runs serve."""
    global _LOADED
    _LOADED = snapshot(tools)


def preflight(tools: Path) -> str | None:
    """新しいコードで tasks.py が読み込めるか。だめならエラーの最後の数行を返す。"""
    try:
        r = subprocess.run([sys.executable, str(tools / "tasks.py"), "where"], capture_output=True, text=True,
                           timeout=60, env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"})
    except Exception as ex:
        return str(ex) or repr(ex)
    if r.returncode != 0:
        return "\n".join((r.stderr or r.stdout).strip().splitlines()[-6:]) or f"終了コード {r.returncode}"
    return None


def _log(msg: str) -> None:
    sys.stderr.write(f"[自動再起動] {msg}\n")
    sys.stderr.flush()


def _exec() -> None:
    args = [sys.executable, *sys.argv]
    if sys.platform == "win32":   # the C runtime joins the arguments with spaces and does not quote them
        args = [subprocess.list2cmdline([a]) for a in args]
    os.execv(sys.executable, args)


def loop(tools: Path, busy: Callable[[], bool], stop_busy: Callable[[], None]) -> None:
    base = _LOADED if _LOADED is not None else snapshot(tools)
    seen, changed_at = base, 0.0
    retry_at, delay = 0.0, RETRY
    logged = None

    def log_once(msg: str) -> None:   # the same problem can come back every few seconds
        nonlocal logged
        if msg != logged:
            logged = msg
            _log(msg)

    def running() -> bool | None:
        """Whether work is running. None when that cannot be told (for example a locked database)."""
        try:
            return bool(busy())
        except Exception as ex:
            log_once(f"進行中の処理を確かめられません（あとでもう一度確かめます）: {ex!r}")
            return None

    def step() -> None:
        nonlocal seen, changed_at, retry_at, delay
        cur = snapshot(tools)
        if cur == base:
            if cur != seen:        # 変更が取り消された
                seen = cur
                STATE.update(_IDLE)
                FORCE.clear()
            return
        if cur != seen:            # まだ書き換えが続いている
            seen, changed_at = cur, time.monotonic()
            retry_at, delay = 0.0, RETRY
            STATE.update(pending=True, since=str(time.time_ns()), waiting=False, error=False)
            return
        if time.monotonic() - changed_at < SETTLE:
            return
        forced = FORCE.is_set()
        if STATE["error"] and not forced and time.monotonic() < retry_at:
            return
        # Not knowing counts as running, unless the person chose to switch without waiting.
        if not forced and running() is not False:
            STATE["waiting"] = not STATE["error"]
            return
        STATE["waiting"] = False   # nothing is running: hold queued requests until the new process takes over
        err = preflight(tools)
        if snapshot(tools) != cur:
            return
        if not err:
            STATE["error"] = False
            if forced:
                stop_busy()
            now = running()        # 起動確認のあいだに始まった処理も待つ
            if now or (now is None and not forced):
                STATE["waiting"] = True
                return
            _log("本体のコードが変わったので起動し直します")
            sys.stdout.flush()
            try:
                _exec()
            except OSError as ex:
                err = str(ex) or repr(ex)
        log_once(f"新しいコードが読み込めないので、今のまま動かします（直して保存するか、しばらくすると、また試します）:\n{err}")
        STATE.update(waiting=False, error=True)
        FORCE.clear()
        retry_at, delay = time.monotonic() + delay, min(delay * 2, RETRY_MAX)

    while True:
        time.sleep(INTERVAL)
        try:
            step()
        except Exception as ex:   # an uncaught error here would end the watcher for good
            log_once(f"変更の確認に失敗しました（続けて確かめます）: {ex!r}")


def restart(*, fresh_process: bool = False) -> None:
    """画面への応答を返す時間を置いてから、serve を起動し直す。"""
    RESTARTING.set()

    def go():
        time.sleep(0.5)
        _log("画面の操作で起動し直します")
        sys.stdout.flush()
        try:
            if fresh_process:
                # launchd が新しい子を作る。execv では失効した Mach ポートを引き継ぐ。
                # On Windows execv ends this process, so first_run.py starts the next one (serve_managed).
                os._exit(RESTART_EXIT)
            _exec()
        except OSError as ex:
            _log(f"再起動できませんでした: {ex}")
            RESTARTING.clear()
    threading.Thread(target=go, daemon=True).start()


def start(tools: Path, busy: Callable[[], bool], stop_busy: Callable[[], None]) -> None:
    if enabled():
        threading.Thread(target=loop, args=(tools, busy, stop_busy), daemon=True).start()
