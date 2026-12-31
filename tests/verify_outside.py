"""tests/verify.py --outside: browser tests on real ports, for what a run inside a command sandbox cannot do.

Terminals, downloads, PDFs, the full Chrome and VS Code need it. Outside a sandbox nothing else stops a test from
writing to your own settings, so each one gets a home, a workspace and a temporary folder of its own, a free port, and
only the few environment variables named in KEPT. What it leaves running is stopped, and the folder is removed.
"""
from __future__ import annotations

import os
import re
import shlex
import shutil
import signal
import site
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Callable

APP = Path(__file__).resolve().parent.parent
KEPT = {"PATH", "LANG", "LC_ALL", "LC_CTYPE", "SHELL", "USER", "LOGNAME", "SYSTEMROOT", "COMSPEC", "PATHEXT", "WINDIR", "PROGRAMFILES"}
TEST_WEB = "0.0.81"   # @vscode/test-web
CHROME, WEB = "Chrome for Testing", "@vscode/test-web"
CHROME_APP = "chromium-*/*/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
WAIT = 60   # seconds for a test server to answer (the first start of VS Code downloads it)


def tool_dirs() -> list[Path]:
    """Where --fetch puts its downloads, and where they are looked for. A run inside a sandbox and one outside may have different temporary folders."""
    places = [Path(tempfile.gettempdir())]
    if hasattr(os, "getuid"):
        places.append(Path(f"/private/tmp/claude-{os.getuid()}"))
    found = [Path(os.environ["VERIFY_TOOLS"])] if os.environ.get("VERIFY_TOOLS") else [p / "verify-tools" for p in dict.fromkeys(places)]
    # what is in there gets executed: never from a folder another user made
    return [p for p in found if not p.exists() or not hasattr(os, "getuid") or p.stat().st_uid == os.getuid()]


def find_tool(needs: str) -> str | None:
    """The path of what a test names after '// Needs:', or None when it is not here."""
    if CHROME in needs:
        roots = [d / "browsers" for d in tool_dirs()] + browser_dirs()
        found = [p for r in roots for p in r.glob(CHROME_APP)]
        return str(max(found, key=lambda p: int(re.search(r"chromium-(\d+)", str(p)).group(1)))) if found else None
    if WEB in needs:
        return next((str(d) for d in tool_dirs() if (d / "node_modules" / WEB / "package.json").is_file()), None)
    return None


def browser_dirs() -> list[Path]:
    own = os.environ.get("PLAYWRIGHT_BROWSERS_PATH")
    home = Path.home()
    return [p for p in ([Path(own)] if own else []) + [home / "Library/Caches/ms-playwright", home / ".cache/ms-playwright", home / "AppData/Local/ms-playwright"]
            if p.is_dir()]


def fetch(node: str, core: str) -> int:
    """Download the full Chrome for Testing and VS Code's web test server (about 700 MB) to a temporary folder."""
    root = tool_dirs()[0]
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    npm = shutil.which("npm")
    if not npm:
        print("✗ npm was not found")
        return 1
    steps = [([npm, "install", "--prefix", str(root), "--cache", str(root / "npm-cache"), "--ignore-scripts", "--no-audit", "--no-fund", f"{WEB}@{TEST_WEB}"], {}),
             ([node, str(Path(core, "cli.js")), "install", "chromium", "--no-shell"], {"PLAYWRIGHT_BROWSERS_PATH": str(root / "browsers")})]
    for cmd, env in steps:
        done = subprocess.run(cmd, cwd=root, env={**os.environ, **env}, stdin=subprocess.DEVNULL, capture_output=True, text=True)
        if done.returncode:
            print(f"✗ {' '.join(cmd[:3])} …\n{(done.stderr or done.stdout)[-800:]}")
            return 1
    shutil.rmtree(root / "npm-cache", ignore_errors=True)
    print(f"✓ {CHROME} and {WEB} are in {root} (remove the folder when you are done)")
    return 0


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def ports_work() -> bool:
    try:
        return free_port() > 0
    except OSError:
        return False


def outside_env(root: Path, home: Path) -> dict[str, str]:
    """Everything a test may know about this computer."""
    own = root / "home"
    env = {k: v for k, v in os.environ.items() if k.upper() in KEPT}
    env |= {"HOME": str(own), "USERPROFILE": str(own), "TMPDIR": str(root), "TEMP": str(root), "TMP": str(root), "BRIDGE_HOME": str(home),
            "BRIDGE_REMOTE_PORT": str(free_port()), "BRIDGE_AUTORELOAD": "0", "PYTHONUSERBASE": site.getuserbase(), "DAYSHIRUBE_TEST_PIPE": "0"}
    if browsers := browser_dirs():
        env["PLAYWRIGHT_BROWSERS_PATH"] = str(browsers[0])
    return env


def server_command(spec: str, port: int) -> list[str]:
    """The test server of a run without ports, told to listen on a real one (the others read FIXTURE_PORT)."""
    script, *args = shlex.split(spec)
    return [sys.executable, "-B", script, *(str(port) if a.isdecimal() else a for a in args)]


def end(proc: subprocess.Popen) -> None:
    """Stop a process and everything it started in its group."""
    if os.name != "nt":
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            pass
    elif proc.poll() is None:
        proc.kill()
    proc.wait()


def end_leftovers(root: Path) -> None:
    """Stop what left its group on purpose (the terminal keeper). Its command line names the folder of this test, which no one else uses."""
    if not shutil.which("pgrep"):
        return
    for pid in subprocess.run(["pgrep", "-f", re.escape(str(root))], capture_output=True, text=True).stdout.split():
        if int(pid) != os.getpid():
            try:
                os.kill(int(pid), signal.SIGTERM)
            except (ProcessLookupError, PermissionError):
                pass


def answers(port: int, server: subprocess.Popen) -> bool:
    until = time.monotonic() + WAIT
    while time.monotonic() < until and server.poll() is None:
        try:   # VS Code listens on the IPv6 address of localhost only
            socket.create_connection(("localhost", port), 1).close()
            return True
        except OSError:
            time.sleep(.2)
    return False


def run(cmd: list[str], env: dict[str, str], timeout: int, log: Path, prepare: Callable[[Path], object]) -> tuple[int, float]:
    """Like verify.run(), on a real port. prepare(folder) makes the workspace."""
    start = time.monotonic()
    root = Path(tempfile.mkdtemp(prefix="v-"))   # short: the path of a socket has to fit in 104 characters
    server, spec = None, env.get("DAYSHIRUBE_PIPE_SERVER")
    options = dict(start_new_session=os.name != "nt", stdin=subprocess.DEVNULL, stderr=subprocess.STDOUT, cwd=APP)
    try:
        (root / "home").mkdir()
        prepare(root / "ws")
        mine = outside_env(root, root / "ws") | {k: v for k, v in env.items() if k.startswith(("VERIFY_", "DAYSHIRUBE_TEST_SLOT"))}
        with log.open("wb") as out:
            if spec:
                port = free_port()
                cmd = [re.sub(r"^http://127\.0\.0\.1:\d+", f"http://127.0.0.1:{port}", x) for x in cmd]
                with log.with_suffix(".server.log").open("wb") as said:
                    server = subprocess.Popen(server_command(spec, port), env=mine | {"FIXTURE_PORT": str(port)}, stdout=said, **options)
                if not answers(port, server):
                    out.write(b"Error: the test server did not start: " + log.with_suffix(".server.log").read_bytes()[-1500:])
                    return 1, time.monotonic() - start
            proc = subprocess.Popen(cmd, env=mine, stdout=out, **options)
            try:
                code = proc.wait(timeout)
            except subprocess.TimeoutExpired:
                code = -1
            finally:
                end(proc)
        return code, time.monotonic() - start
    except (RuntimeError, OSError, subprocess.TimeoutExpired) as error:
        log.write_text(f"Error: {error}", encoding="utf-8")
        return 1, time.monotonic() - start
    finally:
        if server:
            end(server)
        end_leftovers(root)
        shutil.rmtree(root, ignore_errors=True)
