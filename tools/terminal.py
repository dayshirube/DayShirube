"""画面のターミナル（チャットの右パネル。app/js/features/chat-terminal.js）。

PC の中で疑似端末（pty）を開いてシェルを動かし、画面と文字をやりとりする。
  - 使えるのは、この PC の画面からだけ。serve が localhost・独自ヘッダ（X-Focus）・スマホの入口を通っていないこと
    （X-Bridge-Remote が無い）を確かめる。スマホ・Cloud の入口（tools/remote.py）は /api/terminal を通さない。
  - 出力は端末ごとにためて（最大 MAX_BUF バイト）、画面は「どこまで読んだか」を渡して続きをもらう（待ち受けつき）。
  - 画面が問い合わせてこなくなった端末（ページを閉じたなど）は IDLE_CLOSE 秒で閉じる。
  - Mac・Linux のシェルは serve とは別の常駐プロセス（番人。`python3 tools/terminal.py daemon <ソケット>`）が持つ。serve は
    自分で起動し直す（autoreload の os.execv）ので、serve の子にするとそのたびにシェルが終わってしまうため。
    serve の handle_post・handle_get は、利用者だけが読めるソケット（Unix ドメイン）で番人に取り次ぐだけ。
    番人は初めて開くときに serve が起こし、端末が無いまま DAEMON_IDLE 秒たつと自分で終わる。
  - Windows sessions use ConPTY and end when the managed server exits.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import secrets
import select
import signal
import socket
import socketserver
import subprocess
import sys
import tempfile
import struct
import threading
import time
import warnings
from pathlib import Path

WINDOWS = sys.platform == "win32"
if not WINDOWS:
    import fcntl
    import pty
    import termios

MAX_TERMS = 8
MAX_BUF = 1024 * 1024
MAX_INPUT = 64 * 1024
IDLE_CLOSE = 60 * 60
DAEMON_IDLE = 10 * 60
WAIT = 20

_LOCK = threading.Lock()
_TERMS: dict[str, "Term"] = {}


class Term:
    def __init__(self, cwd: Path, cols: int, rows: int):
        self.id = secrets.token_hex(8)
        self.cwd = str(cwd)
        self.buf = bytearray()
        self.base = 0           # buf[0] が、始めから数えて何バイト目か
        self.alive = True
        self.code: int | None = None
        self.seen = time.monotonic()
        self.cond = threading.Condition()
        env = {k: v for k, v in os.environ.items() if k not in ("BRIDGE_HOME",)}
        env.update(TERM="xterm-256color", COLORTERM="truecolor", TERM_PROGRAM="DayShirube")
        if WINDOWS:
            from terminal_windows import PseudoConsole
            self.console = PseudoConsole(self.cwd, cols, rows, env)
            return
        shell = os.environ.get("SHELL") or "/bin/zsh"
        if not Path(shell).is_file():
            shell = "/bin/sh"
        env.setdefault("LANG", "ja_JP.UTF-8")
        with warnings.catch_warnings():   # 複数スレッドの中での fork の注意（子はすぐ exec するので問題ない）
            warnings.simplefilter("ignore", DeprecationWarning)
            pid, fd = pty.fork()
        if pid == 0:   # 子: 作業フォルダでログインシェル
            try:
                os.chdir(self.cwd)
                os.execvpe(shell, [shell, "-l"], env)
            finally:
                os._exit(127)
        self.pid, self.fd = pid, fd
        self.resize(cols, rows)

    def start(self) -> None:
        threading.Thread(target=self._read, daemon=True, name=f"term-{self.id}").start()
        if WINDOWS:
            self.console.start(lambda: time.monotonic() - self.seen > IDLE_CLOSE)

    def _read(self) -> None:
        while True:
            try:
                if WINDOWS:
                    data = self.console.read()
                else:
                    r, _, _ = select.select([self.fd], [], [], 1.0)
                    if not r:
                        if time.monotonic() - self.seen > IDLE_CLOSE:
                            self.close()
                        continue
                    data = os.read(self.fd, 65536)
            except OSError:
                data = b""
            if not data:
                self.code = self._finish_reading()
            with self.cond:
                if data:
                    self.buf += data
                    over = len(self.buf) - MAX_BUF
                    if over > 0:
                        del self.buf[:over]
                        self.base += over
                else:
                    self.alive = False
                self.cond.notify_all()
            if not data:
                with _LOCK:
                    _TERMS.pop(self.id, None)
                return

    def _finish_reading(self):
        if WINDOWS:
            return self.console.finish_reading()
        try:
            _, status = os.waitpid(self.pid, 0)
            return os.waitstatus_to_exitcode(status)
        except ChildProcessError:
            return None
        finally:
            try:
                os.close(self.fd)
            except OSError:
                pass

    def resize(self, cols: int, rows: int) -> None:
        cols, rows = terminal_size(cols, rows)
        if WINDOWS:
            self.console.resize(cols, rows)
            return
        try:
            fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
        except OSError:
            pass

    def write(self, data: str) -> None:
        b = data.encode("utf-8")[:MAX_INPUT]
        while b:
            try:
                n = self.console.write(b) if WINDOWS else os.write(self.fd, b)
            except BlockingIOError:
                time.sleep(0.01)
                continue
            b = b[n:]

    def poll(self, since: int, wait: float) -> dict:
        self.seen = time.monotonic()
        end = time.monotonic() + wait
        with self.cond:
            while self.alive and self.base + len(self.buf) <= since and time.monotonic() < end:
                self.cond.wait(max(0.0, end - time.monotonic()))
            start = max(since, self.base)
            data = bytes(self.buf[start - self.base:])
            nxt = self.base + len(self.buf)
        return {"data": base64.b64encode(data).decode("ascii"), "next": nxt, "alive": self.alive, "code": self.code,
                "lost": start > since}

    def close(self) -> None:
        if not self.alive:
            return
        if WINDOWS:
            self.console.close()
            return
        for sig in (signal.SIGHUP, signal.SIGTERM):
            try:
                os.killpg(os.getpgid(self.pid), sig)
            except (ProcessLookupError, PermissionError, OSError):
                pass
            time.sleep(0.05)


def _get(tid: str) -> Term:
    with _LOCK:
        t = _TERMS.get(str(tid))
    if not t:
        raise LookupError("このターミナルは終了しています")
    return t


def terminal_size(cols: int, rows: int) -> tuple[int, int]:
    return max(10, min(int(cols), 500)), max(3, min(int(rows), 300))


def open_term(cwd: str, cols: int = 80, rows: int = 24) -> dict:
    d = Path(os.path.expanduser(str(cwd or ""))) if cwd else Path.home()
    if not d.is_dir():
        d = Path.home()
    with _LOCK:
        if len(_TERMS) >= MAX_TERMS:
            raise ValueError(f"ターミナルは同時に {MAX_TERMS} つまでです。使っていないものを閉じてください")
        t = Term(d.resolve(), *terminal_size(cols, rows))
        _TERMS[t.id] = t
    t.start()
    return {"id": t.id, "cwd": t.cwd}


def _local_post(req: dict) -> dict:
    a = req.get("action")
    if a == "open":
        return open_term(str(req.get("cwd") or ""), int(req.get("cols") or 80), int(req.get("rows") or 24))
    if a == "list":   # 開いている端末（ページを読み込み直したあとに付け直す）
        with _LOCK:
            ts = [t for t in _TERMS.values() if t.alive]
        return {"terms": [{"id": t.id, "cwd": t.cwd} for t in ts]}
    t = _get(str(req.get("id") or ""))
    if a == "input":
        data = req.get("data")
        if not isinstance(data, str):
            raise ValueError("入力が不正です")
        t.write(data)
    elif a == "resize":
        t.resize(int(req.get("cols") or 80), int(req.get("rows") or 24))
    elif a == "close":
        t.close()
    else:
        raise ValueError("操作が不明です")
    return {"ok": True}


def close_all() -> None:
    with _LOCK:
        ts = list(_TERMS.values())
    for t in ts:
        t.close()


# ================= 番人（シェルを持つ常駐プロセス） =================
_ME = Path(__file__).resolve()


def _stamp() -> int:
    try:
        return _ME.stat().st_mtime_ns
    except OSError:
        return 0


def sock_path() -> str:
    """番人の待ち受け口。本体（毎日使う版・試す版）とワークスペースごとに分ける。利用者だけのフォルダに置く"""
    if os.environ.get("BRIDGE_TERM_SOCK"):
        return os.environ["BRIDGE_TERM_SOCK"]
    main = sys.modules.get("tasks") or sys.modules.get("__main__")   # serve（tasks.py）が使っているワークスペース
    ws = getattr(main, "ROOT", None) or os.environ.get("BRIDGE_HOME", "")
    key = hashlib.sha256(f"{_ME.parent.parent}\0{Path(ws).resolve() if ws else ''}".encode()).hexdigest()[:12]
    return os.path.join(tempfile.gettempdir(), f"dayshirube-term-{os.getuid()}-{key}.sock")


class _Handler(socketserver.StreamRequestHandler):
    def handle(self):
        srv = self.server
        srv.seen = time.monotonic()
        stop = False   # quit: 返事を書いてから止める（先に止めると、返事の前にプロセスが終わることがある）
        try:
            msg = json.loads(self.rfile.readline(4 * MAX_INPUT) or b"{}")
            op = msg.get("op")
            if op == "ping":
                with _LOCK:
                    n = len(_TERMS)
                res = {"stamp": srv.stamp, "terms": n, "pid": os.getpid()}
            elif op == "quit":
                with _LOCK:
                    n = len(_TERMS)
                res = {"quit": n == 0}
                stop = n == 0
            elif op == "get":
                res = _get(str(msg.get("id") or "")).poll(max(0, int(msg.get("since") or 0)), WAIT)
            elif op == "post":
                res = _local_post(msg.get("req") if isinstance(msg.get("req"), dict) else {})
            else:
                raise ValueError("操作が不明です")
            out = {"ok": res}
        except LookupError as ex:
            out = {"error": str(ex), "kind": "lookup"}
        except (ValueError, TypeError, OSError) as ex:
            out = {"error": str(ex), "kind": "value"}
        srv.seen = time.monotonic()
        try:
            self.wfile.write(json.dumps(out, ensure_ascii=False).encode("utf-8") + b"\n")
            self.wfile.flush()
        except OSError:
            pass
        if stop:
            threading.Thread(target=srv.shutdown, daemon=True).start()


if not WINDOWS:
    class _Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
        daemon_threads = True


def daemon(path: str) -> None:
    """番人の本体。同じ口に番人がもういれば、何もせずに終わる"""
    try:
        _ask({"op": "ping"}, path, timeout=2)
        return
    except OSError:
        pass
    try:
        os.unlink(path)
    except FileNotFoundError:
        pass
    old = os.umask(0o077)   # 口は利用者だけが開ける
    try:
        srv = _Server(path, _Handler)
    finally:
        os.umask(old)
    srv.stamp, srv.seen = _stamp(), time.monotonic()

    def watch():   # 端末が無いまましばらくたったら終わる
        while True:
            time.sleep(15)
            with _LOCK:
                n = len(_TERMS)
            if n == 0 and time.monotonic() - srv.seen > DAEMON_IDLE:
                srv.shutdown()
                return
    threading.Thread(target=watch, daemon=True).start()
    signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=srv.shutdown, daemon=True).start())
    try:
        srv.serve_forever(poll_interval=0.5)
    finally:
        close_all()
        srv.server_close()
        try:
            if os.stat(path).st_ino and Path(path).is_socket():
                os.unlink(path)
        except OSError:
            pass


def _ask(msg: dict, path: str | None = None, timeout: float = WAIT + 10) -> dict:
    """番人に1つ頼む（OSError: 番人がいない）"""
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as c:
        c.settimeout(timeout)
        c.connect(path or sock_path())
        c.sendall(json.dumps(msg, ensure_ascii=False).encode("utf-8") + b"\n")
        buf = b""
        while not buf.endswith(b"\n"):
            chunk = c.recv(65536)
            if not chunk:
                break
            buf += chunk
    out = json.loads(buf or b"{}")
    if "ok" in out:
        return out["ok"]
    if out.get("kind") == "lookup":
        raise LookupError(out.get("error") or "このターミナルは終了しています")
    raise ValueError(out.get("error") or "ターミナルの番人が応答しません")


_START = threading.Lock()


def _ensure() -> None:
    """番人を起こす。古いコードの番人で端末が無ければ、入れ替える"""
    with _START:
        try:
            p = _ask({"op": "ping"}, timeout=2)
            if p.get("stamp") == _stamp() or p.get("terms"):
                return
            _ask({"op": "quit"}, timeout=2)
            time.sleep(0.3)
        except OSError:
            pass
        subprocess.Popen([sys.executable, str(_ME), "daemon", sock_path()], start_new_session=True, close_fds=True,
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, cwd=str(Path.home()))
        end = time.monotonic() + 5
        while time.monotonic() < end:
            try:
                _ask({"op": "ping"}, timeout=1)
                return
            except OSError:
                time.sleep(0.05)
        raise ValueError("ターミナルの番人を起動できませんでした")


# ================= serve から呼ぶ（番人に取り次ぐ） =================
def handle_post(req: dict) -> dict:
    """POST /api/terminal: {action: open|list|input|resize|close, ...}"""
    if WINDOWS:
        return _local_post(req)
    a = req.get("action")
    if a == "open":
        _ensure()
    try:
        return _ask({"op": "post", "req": req}, timeout=10)
    except OSError:
        if a == "list":
            return {"terms": []}
        raise LookupError("このターミナルは終了しています")


def handle_get(tid: str, since: int) -> dict:
    """GET /api/terminal?id=&since=: 続きの出力（無ければ少し待つ）"""
    if WINDOWS:
        return _get(tid).poll(max(0, int(since)), WAIT)
    try:
        return _ask({"op": "get", "id": str(tid), "since": max(0, int(since))})
    except OSError:
        raise LookupError("このターミナルは終了しています")


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "daemon":
        daemon(sys.argv[2])
    else:
        print("使い方: python3 tools/terminal.py daemon <ソケットのパス>")
