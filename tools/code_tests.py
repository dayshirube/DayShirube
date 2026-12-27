"""Run the tests of a project for DayShirube AI, in folders the person has agreed to (docs/agents/dayshirube-ai.md).

The AI names test files, never a command: this module picks the runner from the file itself (unittest, pytest, node --test,
vitest, jest) and code_sandbox.py restricts it. A Desk belongs to the server, not to the AI's process, for two reasons: the AI
cannot widen its own folder, and an AI that is already inside the sandbox for the books could not start another one.

  tasks.py code-tests                   folders that were agreed to or refused
  tasks.py code-tests forget <folder>   ask again the next time
"""
from __future__ import annotations

import datetime as dt
import glob
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path

import code_sandbox

RECORD = ".bridge/code-tests.json"
CARD = "試験の実行"
CARD_SUMMARY = "このフォルダでは、AI がコードを直したあとに試験を動かします。外部への接続はできず、書き込めるのはこのフォルダと一時フォルダだけです。聞くのは最初の1回だけです。"
URL_ENV, TOKEN_ENV = "DAYSHIRUBE_TESTS_URL", "DAYSHIRUBE_TESTS_TOKEN"
SECONDS = 120          # for one request
BASELINE_SECONDS = 60
MAX_FILES = 12
TAIL = 3500            # characters of a failing file's output that go back to the AI
SKIP_DIRS = {"node_modules", "__pycache__", "venv", "env", "dist", "build", "target", "site-packages", "vendor", "coverage"}
PY_TEST = re.compile(r"(?:test_.+|.+_test)\.py")
JS_TEST = re.compile(r".+\.(?:test|spec)\.(?:[cm]?[jt]s|[jt]sx)")
# What a test says when the sandbox, and not the code, stopped it.
RESTRICTED = re.compile(r"Operation not permitted|\bEPERM\b|sandbox_apply|nodename nor servname|ENOTFOUND|EAI_AGAIN|Temporary failure in name resolution")
MISSING_RUNNER = re.compile(r"No module named '?pytest'?|bad option: --test|command not found")

_write = threading.Lock()


# ---------- which folders ----------

def _load(ws: Path) -> dict:
    try:
        found = json.loads((ws / RECORD).read_text(encoding="utf-8"))
        return found if isinstance(found, dict) else {}
    except (OSError, ValueError):
        return {}


def _save(ws: Path, folder: str, allow: bool | None) -> None:
    with _write:
        record = _load(ws)
        record.pop(folder, None)
        if allow is not None:
            record[folder] = {"allow": allow, "at": dt.datetime.now().isoformat(timespec="seconds")}
        target = ws / RECORD
        target.parent.mkdir(parents=True, exist_ok=True)
        part = target.with_name(f"{target.name}.{os.getpid()}.part")
        part.write_text(json.dumps(record, ensure_ascii=False, indent=1), encoding="utf-8")
        part.replace(target)


def answered(ws: Path, folder: Path) -> bool | None:
    row = _load(ws).get(str(folder.resolve()))
    return row.get("allow") if isinstance(row, dict) and isinstance(row.get("allow"), bool) else None


def suitable(ws: Path, folder: Path) -> bool:
    """A code folder of its own. The workspace holds the person's records, and tests may write anywhere in their folder."""
    ws, folder, home = ws.resolve(), folder.resolve(), Path.home().resolve()
    return folder.is_dir() and not (folder == ws or folder in ws.parents or ws in folder.parents or folder == home or folder in home.parents)


# ---------- test files ----------

def is_test(path: Path) -> bool:
    return bool(PY_TEST.fullmatch(path.name) or JS_TEST.fullmatch(path.name))


def test_files(folder: Path, limit: int = 40_000) -> list[Path]:
    """The test files of a folder. The new files of this turn are on disk too."""
    found, seen = [], 0
    for root, dirs, names in os.walk(folder):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and not d.startswith("."))
        seen += len(names)
        found += [p for n in sorted(names) if is_test(p := Path(root) / n)]
        if seen > limit:
            break
    return found


def _text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace")[:400_000]
    except OSError:
        return ""


def related(folder: Path, changed: list[Path], limit: int = MAX_FILES) -> list[Path]:
    """Tests worth running after these files changed: edited tests, then tests named after a file, then tests that mention one."""
    names = set()
    for p in changed:
        if not is_test(p):
            stem = p.stem.split(".")[0]
            names.add(p.parent.name if stem in ("__init__", "index") else stem)
    names.discard("")
    mention = re.compile(r"(?<![\w-])(?:" + "|".join(map(re.escape, sorted(names))) + r")(?![\w-])") if names else None
    ranked = []
    for t in test_files(folder):
        own = re.sub(r"^test_|_test$|\.(?:test|spec)$", "", t.stem)
        rank = 0 if t in changed else 1 if own in names else 2 if mention and mention.search(_text(t)) else None
        if rank is not None:
            ranked.append((rank, len(ranked), t))
    return [t for *_, t in sorted(ranked)][:limit]


# ---------- how to run one ----------

def _base(folder: Path, test: Path, marks: tuple[str, ...]) -> Path:
    """The nearest package around the test, inside the folder."""
    for p in test.parents:
        if p == folder or any((p / m).is_file() for m in marks):
            return p
    return folder


def _up(base: Path, folder: Path, *names: str) -> Path | None:
    for p in (base, *base.parents):
        for n in names:
            if os.access(p / n, os.X_OK):
                return p / n
        if p == folder:
            break
    return None


@lru_cache(maxsize=8)
def _user_base(python: str) -> str:
    """Where this Python keeps packages installed for the person (pip install --user). HOME is another folder during the tests."""
    try:
        r = subprocess.run([python, "-I", "-c", "import site; print(site.getuserbase())"], capture_output=True, text=True, timeout=10)
        return r.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def _pytest(base: Path, text: str) -> bool:
    if (base / "pytest.ini").is_file() or "[tool.pytest" in _text(base / "pyproject.toml") or "[tool:pytest]" in _text(base / "setup.cfg"):
        return True
    return "import unittest" not in text and "from unittest" not in text


def command(folder: Path, test: Path) -> tuple[str, list[str], Path, dict] | None:
    """(runner, arguments, folder to run in, extra environment), or None when no known runner fits."""
    text = _text(test)
    if PY_TEST.fullmatch(test.name):
        base = _base(folder, test, ("pyproject.toml", "setup.py", "setup.cfg", "pytest.ini"))
        env = {"PYTHONPATH": os.pathsep.join([str(base), str(base / "src")])}
        if own := _up(base, folder, ".venv/bin/python", "venv/bin/python"):
            python = str(own)
        else:   # started outside the sandbox to ask it a question, so never one that lies in the folder
            python = shutil.which("python3") or ""
            if not python or folder in Path(python).resolve().parents:
                python = sys.executable
            if found := _user_base(python):
                env["PYTHONUSERBASE"] = found
        if _pytest(base, text):
            return "pytest", [python, "-m", "pytest", "-q", "-rfE", "--color=no", "-p", "no:cacheprovider", str(test.relative_to(base))], base, env
        where = test.parent
        if (where / "__init__.py").is_file() and where != base:
            return "unittest", [python, "-m", "unittest", ".".join(test.relative_to(base).with_suffix("").parts)], base, env
        return "unittest", [python, "-m", "unittest", "discover", "-s", str(where), "-p", glob.escape(test.name)], base, env
    base = _base(folder, test, ("package.json",))
    if "node:test" in text:
        node = shutil.which("node") or next((p for p in ("/opt/homebrew/bin/node", "/usr/local/bin/node") if os.access(p, os.X_OK)), None)
        return ("node", [node, "--test", "--test-reporter=tap", str(test)], base, {}) if node else None
    if tool := _up(base, folder, "node_modules/.bin/vitest"):
        return "vitest", [str(tool), "run", "--reporter=tap-flat", str(test)], base, {}
    if tool := _up(base, folder, "node_modules/.bin/jest"):
        return "jest", [str(tool), "--ci", "--runTestsByPath", str(test)], base, {}
    return None


# ---------- what it said ----------

def parse(kind: str, code: int | None, out: str) -> dict:
    """{state, passed, skipped, failed: [names]}. state: pass, fail, blocked (by the sandbox), none (no tests in it), time."""
    row = {"state": "time", "passed": 0, "skipped": 0, "failed": []}
    if code is None:
        return row
    if MISSING_RUNNER.search(out) and code != 0:
        return {**row, "state": "blocked"}
    number = lambda pattern: int(m[1]) if (m := re.search(pattern, out)) else 0
    failed, blocked = [], []
    if kind == "unittest":
        total = number(r"(?m)^Ran (\d+) tests? in")
        for block in re.split(r"(?m)^={70}$", out)[1:]:
            if name := re.search(r"(?m)^(?:FAIL|ERROR): (.+)$", block):
                (blocked if RESTRICTED.search(block) else failed).append(name[1])
        for name in re.findall(r"(?m)^UNEXPECTED SUCCESS: (.+)$", out):
            failed.append(name)
        row["skipped"] = number(r"(?m)^(?:OK|FAILED) \(.*?\bskipped=(\d+)")
        row["passed"] = max(total - row["skipped"] - len(set(failed + blocked)), 0)
    else:
        if kind == "pytest":
            tally = next((x for x in reversed(out.splitlines()) if re.search(r"\d+ \w+.* in [\d.]+s", x)), "")
            row["passed"], row["skipped"] = (int(m[1]) if (m := re.search(p, tally)) else 0 for p in (r"(\d+) passed", r"(\d+) skipped"))
            failed = [x.split(" - ")[0] for x in re.findall(r"(?m)^(?:FAILED|ERROR) (.+)$", out)]
        elif kind == "node":
            row["passed"], row["skipped"] = number(r"(?m)^# pass (\d+)"), number(r"(?m)^# skipped (\d+)")
            failed = re.findall(r"(?m)^\s*not ok \d+ - (.+?)(?: # .*)?$", out)
        elif kind == "vitest":
            lines = re.findall(r"(?m)^(not ok|ok) \d+ - (.+)$", out)
            row["skipped"] = sum("# SKIP" in x or "# TODO" in x for _, x in lines)
            row["passed"] = sum(s == "ok" for s, _ in lines) - row["skipped"]
            failed = [re.sub(r" # time=.*$", "", x) for s, x in lines if s == "not ok"]
        else:
            tally = re.search(r"(?m)^Tests:.*$", out)
            row["passed"], row["skipped"] = (int(m[1]) if tally and (m := re.search(p, tally[0])) else 0 for p in (r"(\d+) passed", r"(\d+) skipped"))
            failed = [x.strip() for x in re.findall(r"(?m)^\s*● (.+)$", out)]
        if failed and RESTRICTED.search(out):   # these runners do not say which test it was
            failed, blocked = [], failed
    if code != 0 and not failed and not blocked and not (kind == "unittest" and "NO TESTS RAN" in out) and not (kind == "pytest" and code == 5):
        (blocked if RESTRICTED.search(out) else failed).append("起動できませんでした")
    row["failed"] = list(dict.fromkeys(failed))
    row["state"] = "fail" if failed else "blocked" if blocked else "pass" if row["passed"] or row["skipped"] else "none"
    return row


class Desk:
    """Runs tests for one conversation's work folder. approvals: chat_approve.Approvals, or None when nobody can answer."""

    def __init__(self, ws: Path, folder: Path, approvals=None):
        self.ws, self.folder, self.approvals = ws.resolve(), folder.resolve(), approvals
        self.running: set[code_sandbox.Run] = set()
        self.lock = threading.Lock()
        self.one = threading.Lock()   # one request at a time
        self.closed = False

    def close(self) -> None:
        with self.lock:
            self.closed = True
            for run in self.running:
                run.stop()

    def hook(self, msg: dict) -> dict:
        """{"files": [...], "originals": {path: text or None}} -> {"files": [rows]} or {"stop": why, "say": sentence}."""
        try:
            with self.one:
                return self._answer(msg)
        except (OSError, ValueError, TypeError, subprocess.SubprocessError) as ex:
            return {"stop": "error", "say": f"試験を動かせませんでした（{type(ex).__name__}）"}

    def _answer(self, msg: dict) -> dict:
        if not suitable(self.ws, self.folder):
            return {"stop": "folder", "say": "この作業フォルダでは試験を動かせません"}
        files = [self._inside(self.folder, f) for f in list(msg.get("files") or [])[:MAX_FILES]]
        if not files or not all(f.is_file() and is_test(f) for f in files):
            raise ValueError("test files")
        if not code_sandbox.available():
            return {"stop": "sandbox", "say": "この PC では、試験を安全に動かすための制限を使えません"}
        if stop := self._permission():
            return stop
        ended = time.monotonic() + SECONDS
        rows = self._run_all(self.folder, files, ended)
        originals = msg.get("originals") or {}
        if any(r["state"] == "fail" for r in rows) and originals:
            self._mark_old_failures(rows, originals)
        return {"files": rows}

    def _permission(self) -> dict | None:
        import chat_approve
        said = answered(self.ws, self.folder)
        if said is None and self.approvals is not None:
            r = self.approvals.request(CARD, {"path": str(self.folder)})
            if r.get("behavior") == "allow":
                said = True
            elif r.get("message") == chat_approve.DENY_MESSAGE:   # not when nobody answered in time
                said = False
            if said is not None:
                _save(self.ws, str(self.folder), said)
        if said:
            return None
        return {"stop": "refused" if said is False else "unasked",
                "say": "このフォルダで試験を動かすことは許可されていません" if said is False else "このフォルダで試験を動かしてよいか、まだ確認できていません"}

    @staticmethod
    def _inside(folder: Path, name) -> Path:
        f = (folder / str(name)).resolve()
        if folder not in f.parents:
            raise ValueError("outside the folder")
        return f

    def _run_all(self, folder: Path, files: list[Path], ended: float) -> list[dict]:
        with ThreadPoolExecutor(3) as pool:
            return list(pool.map(lambda f: self._run(folder, f, ended), files))

    def _run(self, folder: Path, test: Path, ended: float) -> dict:
        from secrets_vault import redact
        row = {"file": test.relative_to(folder).as_posix()}
        how = command(folder, test)
        if not how:
            return {**row, "state": "blocked", "passed": 0, "skipped": 0, "failed": [], "output": "試験を動かす道具が見つかりません"}
        kind, argv, base, extra = how
        run = code_sandbox.Run()
        with self.lock:
            if self.closed:
                run.stopped = True
            self.running.add(run)
        try:
            with tempfile.TemporaryDirectory(prefix="ds-tests-", ignore_cleanup_errors=True) as d:
                tmp = Path(d).resolve()
                code, out = run(argv, base, writable=[folder, tmp], readable=[self.folder], env={**code_sandbox.environment(tmp), **extra},
                                seconds=ended - time.monotonic())
        finally:
            with self.lock:
                self.running.discard(run)
        found = parse(kind, code, out)
        tail = redact(out[-TAIL * 2:])[-TAIL:].strip() if found["state"] != "pass" else ""
        return {**row, **found, "output": tail}

    def _mark_old_failures(self, rows: list[dict], originals: dict) -> None:
        """A failure that was there before this turn's changes becomes "before": repairing it was not asked for."""
        old = [r for r in rows if r["state"] == "fail" and originals.get(r["file"], "") is not None]
        if not old:
            return
        with tempfile.TemporaryDirectory(prefix="ds-tests-", ignore_cleanup_errors=True) as d:
            copy = Path(d).resolve() / self.folder.name
            # Copied inside the sandbox too: what tests cannot read (keys, .git) is left out of the copy.
            run = code_sandbox.Run()
            # -c (clone on APFS) exists only in the macOS cp; elsewhere a plain recursive copy.
            run(["/bin/cp", "-cR" if sys.platform == "darwin" else "-R", str(self.folder), str(copy)], Path(d), writable=[Path(d)], readable=[self.folder],
                env=code_sandbox.environment(Path(d).resolve()), seconds=30)
            if not copy.is_dir():
                return
            for name, text in originals.items():
                f = self._inside(copy, name)
                if text is None:
                    f.unlink(missing_ok=True)
                else:
                    f.parent.mkdir(parents=True, exist_ok=True)
                    f.write_text(str(text), encoding="utf-8")
            files = [f for r in old if (f := self._inside(copy, r["file"])).is_file()]
            before = {r["file"]: r for r in self._run_all(copy, files, time.monotonic() + BASELINE_SECONDS)}
        for r in old:
            was = before.get(r["file"])
            if was and was["state"] == "fail" and set(r["failed"]) <= set(was["failed"]):
                r["state"] = "before"


def from_env(env=None):
    """The AI's side: a function with the shape of Desk.hook, or None when the server offers no desk."""
    import urllib.request
    env = os.environ if env is None else env
    url, token = env.get(URL_ENV), env.get(TOKEN_ENV)
    if not url or not token:
        return None

    def ask(msg: dict) -> dict:
        import chat_approve
        req = urllib.request.Request(url, data=json.dumps(msg, ensure_ascii=False).encode(), method="POST",
                                     headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"})
        try:
            with urllib.request.urlopen(req, timeout=chat_approve.WAIT_SECONDS + SECONDS + BASELINE_SECONDS + 60) as r:
                return json.load(r)
        except (OSError, ValueError):
            return {"stop": "error", "say": "試験を動かす窓口につながりませんでした"}
    return ask


def cli(ws: Path, argv: list[str]) -> int:
    if not argv:
        rows = _load(ws)
        for folder, row in rows.items():
            print(f"{'動かす' if row.get('allow') else '動かさない'}  {folder}  （{row.get('at', '')[:10]}）")
        if not rows:
            print("試験の実行について答えたフォルダはありません")
        return 0
    if argv[0] == "forget" and len(argv) == 2:
        folder = str(Path(argv[1]).expanduser().resolve())
        if folder not in _load(ws):
            print(f"登録がありません: {folder}")
            return 1
        _save(ws, folder, None)
        print(f"登録を外しました。次に試験を動かすときに、もう一度確認します: {folder}")
        return 0
    print("使い方: tasks.py code-tests [forget <フォルダ>]")
    return 2
