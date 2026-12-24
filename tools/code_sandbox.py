"""Run a project's test command where it can do little harm (tools/code_tests.py). macOS only, through sandbox-exec.

The test code may have been written by an AI a moment ago, so everything is denied first and then allowed again:
  network    none, not even this PC itself (DayShirube and other apps listen there)
  writing    the folder under test and one temporary folder. Not .git, .claude, .codex, .bridge or .vscode, whose
             contents run later outside this sandbox
  reading    the system, language runtimes, the folder under test. Not the rest of the home folder, nor key files
  apps       no Apple Events or Launch Services, which would start something outside the sandbox
The environment is built from scratch, so API keys in ours do not reach the tests.
"""
from __future__ import annotations

import os
import re
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

SANDBOX = "/usr/bin/sandbox-exec"
MARK = "DAYSHIRUBE_TEST_SANDBOX"   # tests/test_inside_code_sandbox.py runs only where this is set
OUTPUT_BYTES = 2_000_000
SYSTEM = ("/usr", "/bin", "/sbin", "/System", "/opt", "/Library/Developer", "/Library/Frameworks", "/Library/Java",
          "/Library/Apple", "/Library/Fonts", "/private/etc", "/private/var/db/timezone", "/private/var/select", "/Applications/Xcode.app")
# Where people install Python and Node.js for themselves. Fixed names: a link inside the project must not widen what can be read.
RUNTIMES = (".pyenv", ".nvm/versions", ".volta/tools", ".volta/bin", ".asdf/installs", ".asdf/shims", ".local/share/uv/python",
            ".local/share/mise/installs", ".local/lib", ".rye/py", ".fnm/node-versions", ".local/share/fnm/node-versions", "Library/Python",
            "miniconda3", "anaconda3", "miniforge3")
NO_WRITE = r"/\.(git|claude|codex|bridge|vscode)(/|$)"
NO_READ = (r"/\.git(/|$)", r"/\.bridge(/|$)", r"/\.env[^/]*$", r"\.env$", r"\.private\.[^/]*$", r"\.tfvars(\.json)?$", r"\.tfstate[^/]*$",
           r"/(\.npmrc|\.pypirc|\.netrc|_netrc|\.pgpass|\.git-credentials|credentials\.json)$", r"/service[-_]?account[^/]*\.json$",
           r"/client_secret[^/]*\.json$", r"/id_(rsa|dsa|ecdsa|ed25519)[^/]*$", r"\.(pem|key|p8|p12|pfx|jks|keystore|ppk)$")
READ_ANYWAY = (r"/\.env\.(example|sample|template|dist)$", r"^/(opt|usr|private/etc|System)/.*\.pem$", r"/(site-packages|node_modules)/.*\.pem$")


def _quoted(text: str) -> str:
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _paths(paths) -> str:
    return " ".join(f"(subpath {_quoted(str(p))})" for p in paths)


def _patterns(patterns) -> str:
    return " ".join(f'(regex #"{x}")' for x in patterns)


def profile(writable: list[Path], readable: list[Path]) -> str:
    """Later rules win. Every path has to be resolved already."""
    home = Path.home()
    own_python = Path(sys.base_prefix).resolve()   # the Python that comes with the DayShirube app
    reads = [*SYSTEM, *(home / p for p in RUNTIMES), own_python, *readable, *writable]
    return "\n".join([
        "(version 1)", "(deny default)", '(import "system.sb")',
        "(allow process-exec process-fork)", "(allow process-info* signal (target same-sandbox))",
        "(allow sysctl-read)", "(allow ipc-posix-sem)", "(allow pseudo-tty)", "(allow file-map-executable)",
        "(allow file-read-metadata)",
        f"(allow file-read* {_paths(reads)})",
        f"(allow file-write* {_paths(writable)})",
        '(allow file-write-data (literal "/dev/null") (literal "/dev/zero"))',
        f"(deny file-write* {_patterns([NO_WRITE])})",
        f"(deny file-read-data file-write* {_patterns(NO_READ)})",
        f"(allow file-read-data {_patterns(READ_ANYWAY)})",
        "(deny network*)",
    ])


_works: bool | None = None
_PROBE = """echo ready
echo inside > "$1/inside" && cat "$1/inside"
cat "$2/outside"
echo written > "$2/written"
cat "$1/probe.private.txt"
/usr/bin/nc -z -w 2 127.0.0.1 "$3" && echo connected
echo end"""


def available() -> bool:
    """True once the restrictions were seen to hold on this PC. False on other systems, and inside another sandbox,
    because macOS cannot nest them. Any doubt means no tests are run."""
    global _works
    if _works is None:
        try:
            _works = sys.platform == "darwin" and _probe()
        except (OSError, subprocess.SubprocessError):
            _works = False
    return _works


def _probe() -> bool:
    with tempfile.TemporaryDirectory(prefix="ds-tests-") as d, socket.socket() as listener:
        root = Path(d).resolve()
        folder = root / "folder"
        folder.mkdir()
        (folder / "probe.private.txt").write_text("secret\n")
        (root / "outside").write_text("secret\n")
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        code, out = Run()(["/bin/sh", "-c", _PROBE, "probe", str(folder), str(root), str(listener.getsockname()[1])], folder,
                          writable=[folder], readable=[], env=environment(folder), seconds=20)
        lines = out.splitlines()
        return (code == 0 and all(x in lines for x in ("ready", "inside", "end")) and "secret" not in lines and "connected" not in lines
                and not (root / "written").exists())


def environment(tmp: Path) -> dict[str, str]:
    home = tmp / "home"
    home.mkdir(exist_ok=True)
    real = Path.home()
    path = [*os.environ.get("PATH", "").split(os.pathsep), *(str(real / p) for p in (".pyenv/shims", ".volta/bin", ".asdf/shims")),
            "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
    return {"PATH": os.pathsep.join(dict.fromkeys(p for p in path if p)), "HOME": str(home), "TMPDIR": str(tmp),
            "LANG": "en_US.UTF-8", "LC_ALL": "en_US.UTF-8", "CI": "1", "NO_COLOR": "1", MARK: "1",
            "PYTHONDONTWRITEBYTECODE": "1", "PYTHONUTF8": "1",
            "PYENV_ROOT": str(real / ".pyenv"), "VOLTA_HOME": str(real / ".volta")}


class Run:
    """One command. stop() may be called from another thread."""

    def __init__(self):
        self.proc: subprocess.Popen | None = None
        self.stopped = False
        self.lock = threading.Lock()

    def stop(self) -> None:
        with self.lock:
            self.stopped = True
            self._kill()

    def _kill(self) -> None:
        if self.proc:
            try:
                os.killpg(self.proc.pid, signal.SIGKILL)
            except OSError:
                pass

    def command(self, argv: list[str], writable: list[Path], readable: list[Path]) -> list[str]:
        return [SANDBOX, "-p", profile([p.resolve() for p in writable], [p.resolve() for p in readable]), *argv]

    def __call__(self, argv: list[str], cwd: Path, *, writable: list[Path], readable: list[Path], env: dict,
                 seconds: float) -> tuple[int | None, str]:
        """(exit code, or None when it ran out of time or was stopped; combined output)."""
        with self.lock:
            if self.stopped or seconds <= 0:
                return None, ""
            self.proc = subprocess.Popen(self.command(argv, writable, readable), cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True)
        got = bytearray()

        def read() -> None:
            while chunk := self.proc.stdout.read1(65536):
                got.extend(chunk)
                if len(got) > OUTPUT_BYTES:   # keep the end, where the results are
                    del got[:-OUTPUT_BYTES // 2]

        reader = threading.Thread(target=read, daemon=True)
        reader.start()
        try:
            code = self.proc.wait(seconds)
        except subprocess.TimeoutExpired:
            code = None
        with self.lock:
            self._kill()   # also what the tests left running
            stopped = self.stopped
        self.proc.wait()
        reader.join(2)
        if not reader.is_alive():
            self.proc.stdout.close()
        text = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", bytes(got).decode("utf-8", "replace"))
        return (None if stopped else code), text
