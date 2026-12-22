#!/usr/bin/env python3
"""Check a change in one command: syntax, the related unit tests and the related browser tests, in parallel.

Only failures are printed (a few lines each, with the path of the full log), so an AI does not spend its context on
passing output, nor on finding playwright-core, a browser and a test server by hand.

  python3 tests/verify.py app/js/features/chat-toc.js tools/agents.py    changed files: syntax + related tests
  python3 tests/verify.py chat-list test_agents tests/md-blocks.browser.cjs    tests by name
  python3 tests/verify.py --changed        every uncommitted file (another session's changes are included)
  python3 tests/verify.py --list <names>   show what would run

Browser tests run without a port (tests/pipe-fixture.cjs), so parallel runs and other sessions do not collide and a
command sandbox can run them. This does not replace tools/release.py prepush, which runs everything before a push.
Exit code: 0 all passed, 1 something failed, 2 something could not be checked (no such test, a missing tool,
or a test that cannot run this way).
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import os
import re
import signal
import site
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP = HERE.parent
sys.path.insert(0, str(APP / "tools"))

import prepush  # noqa: E402

UNIT, BROWSER = "test_*.py", "*.browser.cjs"
RELATED_MAX = 12   # related tests per changed file; the rest is named, never dropped silently
SHOWN = 12         # lines of one failure
SERVERS = {"8770": "tests/pack-browser-server.py serve 8770"}   # default origin in a test → the server it expects; others use browser-launch.cjs's
VIEWER = "tests/code-viewer-server.py"
OUTSIDE = re.compile(r"No answer in 30s: .*cannot pass the pipe|download\.\w+: canceled|ERR_ACCESS_DENIED at http://127\.")   # what a run without a port, or inside a command sandbox, cannot do
NOISE = re.compile(r"^\s*(at |node:|Node\.js v|\[pid=|- |\^|$)|SharedImage|^\s*[{}]\s*$")


def find_playwright() -> str | None:
    """playwright-core: PLAYWRIGHT_CORE, this repository, a sibling project, the npx cache, or a temporary folder."""
    if os.environ.get("PLAYWRIGHT_CORE"):
        return os.environ["PLAYWRIGHT_CORE"]
    tail = "node_modules/playwright-core"
    places = [(APP, (tail,)), (APP.parent, (f"*/{tail}", f"*/src/*/{tail}")), (Path.home() / ".npm/_npx", (f"*/{tail}",)),
              *((Path(t), (f"*/{tail}", f"*/*/{tail}")) for t in dict.fromkeys(("/private/tmp", tempfile.gettempdir())))]
    for root, patterns in places:
        for pattern in patterns:
            for found in sorted(root.glob(pattern)) if root.is_dir() else ():
                if (found / "package.json").is_file():
                    return str(found)
    return None


def find_browser() -> str:
    """The newest installed test Chromium. '-' leaves the choice to playwright-core."""
    roots = [os.environ.get("PLAYWRIGHT_BROWSERS_PATH"), Path.home() / "Library/Caches/ms-playwright", Path.home() / ".cache/ms-playwright",
             Path.home() / "AppData/Local/ms-playwright"]
    found = [p for r in roots if r for p in Path(r).glob("chromium_headless_shell-*/*/*headless*shell*") if p.is_file() and p.suffix in ("", ".exe")]
    return str(max(found, key=lambda p: int(re.search(r"shell-(\d+)", str(p)).group(1)))) if found else "-"


def browser_job(path: Path, core: str, shell: str) -> tuple[list[str], dict[str, str]]:
    """The command and environment of a browser test. What the third argument means is read from the test itself."""
    text = path.read_text(encoding="utf-8")
    env = {"DAYSHIRUBE_TEST_PIPE": "1", "PYTHONUSERBASE": site.getuserbase()}   # tests that switch HOME still find yaml
    args = [prepush.find_node(), str(path), core, shell]
    port = re.search(r"argv\[4\]\s*(?:\|\||\?\?)\s*['\"`]https?://[\w.]+:(\d+)", text)
    top = "\n".join(text.splitlines()[:15])
    pack = (re.search(r"path\.resolve\(process\.argv\[4\]\)", text) and re.search(r"packs/([a-z0-9-]+)", text)
            or re.search(r"<([a-z0-9-]+) パックのフォルダ>", top))
    if "URL を省くと" in top:   # makes its own workspace
        pass
    elif port and port.group(1) in SERVERS:
        args.append(f"http://127.0.0.1:{port.group(1)}")
        env["DAYSHIRUBE_PIPE_SERVER"] = SERVERS[port.group(1)]
    elif port:   # whatever port the test names: the viewer answers on its own only
        args.append("http://127.0.0.1:8976")
    elif pack:
        homes = [APP, *([Path(os.environ["BRIDGE_HOME"])] if os.environ.get("BRIDGE_HOME") else []), *sorted(APP.parent.glob("*workspace*"))]
        args += [str(h / "packs" / pack.group(1)) for h in homes if (h / "packs" / pack.group(1)).is_dir()][:1]
    elif re.search(r"origin\s*=\s*process\.argv\[4\]|goto\(\s*process\.argv\[4\]|,\s*origin\b[^\]]*\]\s*=\s*process\.argv|base\s*=\s*process\.argv\[4\]", text):
        args.append("http://127.0.0.1:8976")
    if "DAYSHIRUBE_PIPE_SERVER" not in env and any(x.startswith("http://127.0.0.1") for x in args):
        # The options of the test server are written in the comment at the top of the test.
        known = set(re.findall(r"'(--[a-z-]+)' in sys\.argv", (APP / VIEWER).read_text(encoding="utf-8")))
        flags = {"--chat-agents", *(known & set(re.findall(r"--[a-z-]+", top)))}
        if "/#/browser" in text:
            flags.add("--browser-pack")
        env["DAYSHIRUBE_PIPE_SERVER"] = " ".join([VIEWER, *sorted(flags)])
        args += [x for x in sorted(flags) if re.search(rf"argv\.includes\(['\"`]{x}", text)]
    return args, env


def related(name: str) -> tuple[list[Path], list[Path]]:
    """Tests about a changed file: named after it, or loading it. Returns (to run, left out because there are too many)."""
    path = APP / name
    stem = re.sub(r"^\d+_", "", path.stem)
    if path.parent == HERE:
        return ([path] if path.match(UNIT) or path.match(BROWSER) else []), []
    unit = sorted(HERE.glob(UNIT))
    if path.suffix == ".py":
        word = re.compile(rf"\bimport {re.escape(stem)}\b|\bfrom {re.escape(stem)} import|\bimport [\w, ]*\b{re.escape(stem)}\b|{re.escape(path.name)}")
        named = [t for t in unit if t.stem == f"test_{stem}" or t.stem.startswith(f"test_{stem}_")]
        found = [*named, *(t for t in unit if t not in named and word.search(t.read_text(encoding="utf-8")))]
    else:
        dash = stem.replace("_", "-")
        browser = sorted(HERE.glob(BROWSER))
        parent = path.parent.name
        names = {dash, f"{parent}-{dash}"}
        found = [t for t in browser if t.name[:-len(".browser.cjs")] in names or any(t.name.startswith(n + "-") for n in names)]
        rel = path.relative_to(APP).parts
        inside = rel[0] == "packs" and len(rel) > 2   # a pack's screen is tested as a whole
        word = re.compile(rf"packs/{re.escape(rel[1])}\b" if inside else rf"(?<![\w-]){re.escape(path.name)}")
        found = [] if inside else found
        found += [t for t in [*browser, *unit] if t not in found and word.search(t.read_text(encoding="utf-8"))]
    return found[:RELATED_MAX], found[RELATED_MAX:]


def resolve(words: list[str]) -> tuple[list[Path], list[Path], list[str], list[str]]:
    """(files for the syntax check, tests, notes, words that match nothing)"""
    files, tests, notes, unknown = [], [], [], []
    for word in words:
        path = Path(word) if Path(word).is_absolute() else APP / word
        if path.is_file():
            path = path.resolve()
            if not path.is_relative_to(APP):
                unknown.append(word)
                continue
            name = path.relative_to(APP).as_posix()
            files.append(path)
            run, left = related(name)
            tests += run
            if left:
                notes.append(f"{name}: {len(left)} more related tests were not run: " + " ".join(t.name.split(".")[0] for t in left))
            if not run and path.suffix in (".py", ".js", ".cjs", ".mjs", ".css", ".html"):
                notes.append(f"{name}: no related test found, only the syntax was checked")
            continue
        base = word.removeprefix("tests/").removeprefix("tests.").removesuffix(".py").removesuffix(".browser.cjs")
        exact = [p for p in (HERE / f"{base}.py", HERE / f"test_{base}.py", HERE / f"{base}.browser.cjs") if p.is_file()]
        hits = exact or [p for pattern in (UNIT, BROWSER) for p in sorted(HERE.glob(pattern)) if any(c in base for c in "*?") and p.match(base + p.name[len(p.name.split(".")[0]):])]
        tests += hits
        if not hits:
            unknown.append(word)
    return list(dict.fromkeys(files)), list(dict.fromkeys(tests)), notes, unknown


def run(cmd: list[str], env: dict[str, str], timeout: int, log: Path) -> tuple[int, float]:
    start = time.monotonic()
    with log.open("wb") as out:
        proc = subprocess.Popen(cmd, cwd=APP, env={**os.environ, **env}, stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT,
                                start_new_session=os.name != "nt")
        try:
            code = proc.wait(timeout)
        except subprocess.TimeoutExpired:
            code = -1
        finally:   # a browser or a test server must not outlive its test
            if os.name != "nt":
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except (ProcessLookupError, PermissionError):
                    pass
            elif proc.poll() is None:
                proc.kill()
            proc.wait()
    return code, time.monotonic() - start


def failure(log: Path, code: int, timeout: int) -> list[str]:
    text = log.read_text(encoding="utf-8", errors="replace")
    if code == -1:
        return [f"timed out after {timeout}s", *[x for x in text.splitlines() if not NOISE.search(x)][-4:]]
    unit = re.search(r"^(?:FAIL|ERROR): .*?(?=^={20,}|^-{20,}\nRan )", text, re.M | re.S)
    if unit:
        rows = unit.group(0).rstrip().splitlines()
        count = len(re.findall(r"^(?:FAIL|ERROR): ", text, re.M))
        return [rows[0], *rows[1:][-(SHOWN - 2):], *([f"... {count} failures in this file"] if count > 1 else [])]
    rows = text.splitlines()
    first = next((i for i, x in enumerate(rows) if re.search(r"\b\w*(?:Error|Exception)\b.*:", x) and not NOISE.search(x)), max(len(rows) - SHOWN, 0))
    where = next((x.strip() for x in rows[first:] if re.search(r"/tests/[\w.-]+\.cjs:\d+", x) and "browser-launch" not in x and "fixture" not in x), "")
    kept = [x[:300] for x in rows[first:] if not NOISE.search(x)][:SHOWN - 1]
    return [*kept, *([where] if where else [])] or ["no output"]


def report(name: str, sec: float, log: Path, code: int, timeout: int) -> None:
    print(f"✗ {name} ({sec:.0f}s)  {log}")
    for row in failure(log, code, timeout):
        print("    " + row)


def syntax_job(path: Path) -> list[str] | None:
    if path.suffix == ".py":
        return [sys.executable, "-c", "import sys; compile(open(sys.argv[1], encoding='utf-8').read(), sys.argv[1], 'exec')", str(path)]
    if path.suffix in (".js", ".cjs", ".mjs") and "vendor" not in path.parts and prepush.find_node():
        return [prepush.find_node(), "--check", str(path)]
    return None


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("what", nargs="*", help="changed files, or names of tests")
    ap.add_argument("--changed", action="store_true", help="all uncommitted files")
    ap.add_argument("--list", action="store_true", help="show what would run")
    ap.add_argument("--timeout", type=int, default=180, help="seconds for one test")
    ap.add_argument("--jobs", type=int, default=max(2, min(6, (os.cpu_count() or 4) // 2)))
    a = ap.parse_args()
    words = a.what + ([n for n, code in prepush._status().items() if "D" not in code and (APP / n).is_file()] if a.changed else [])
    files, tests, notes, unknown = resolve(words)
    for word in unknown:
        print(f"? {word}: no such file or test")
    if not files and not tests:
        print("Nothing to check. Give changed files or test names (see --help).")
        return 2
    jobs: list[tuple[str, list[str], dict[str, str]]] = [(f"syntax {f.relative_to(APP)}", cmd, {}) for f in files if (cmd := syntax_job(f))]
    jobs += [(t.stem, [sys.executable, "-B", "-W", "ignore", "-m", "unittest", "discover", "-s", "tests", "-p", t.name], {}) for t in tests if t.suffix == ".py"]
    browser = [t for t in tests if t.suffix == ".cjs"]
    missing = ""
    if browser:
        core = find_playwright()
        missing = "" if core and prepush.find_node() else "node" if core else "playwright-core (set PLAYWRIGHT_CORE to its folder)"
        if not missing:
            shell = find_browser()
            jobs += [(t.name[:-len(".browser.cjs")], *browser_job(t, core, shell)) for t in browser]
    if a.list:
        for name, cmd, _ in jobs:
            print(name, "" if name.startswith("syntax") else " ".join(cmd[4:] if cmd[0].endswith("node") else []))
        print("\n".join(notes))
        return 0
    logs = Path(tempfile.mkdtemp(prefix="verify-"))
    failed, skipped, again, outside, start = 0, 0, [], [], time.monotonic()
    with cf.ThreadPoolExecutor(a.jobs) as pool:
        going = {pool.submit(run, cmd, env, a.timeout, logs / (re.sub(r"[^\w.-]+", "_", name) + ".log")): name for name, cmd, env in jobs}
        for done in cf.as_completed(going):
            name, (code, sec) = going[done], done.result()
            log = logs / (re.sub(r"[^\w.-]+", "_", name) + ".log")
            if code and code != -1 and any(j[0] == name and j[2] for j in jobs):
                again.append(name)   # a browser test: run it alone before calling it broken
            elif code:
                failed += 1
                report(name, sec, log, code, a.timeout)
            else:
                m = re.search(r"skipped=(\d+)", log.read_text(encoding="utf-8", errors="replace")[-300:])
                skipped += int(m.group(1)) if m else 0
    for name, cmd, env in [j for j in jobs if j[0] in again]:
        log = logs / f"{name}.second.log"
        code, sec = run(cmd, env, a.timeout, log)
        if code and (OUTSIDE.search(log.read_text(encoding="utf-8", errors="replace")) or ".xterm" in Path(cmd[1]).read_text(encoding="utf-8")):
            outside.append(name)
        elif code:
            failed += 1
            report(name, sec, log, code, a.timeout)
        else:
            notes.append(f"{name}: failed in parallel, passed alone (unstable; first failure: {logs / (name + '.log')})")
    for note in notes:
        print("· " + note)
    if skipped:
        print(f"· {skipped} unit tests were skipped (some only run outside a command sandbox)")
    if outside:
        print(f"! not checked, they need a real port or terminal (docs/code-structure.md, outside a command sandbox): {' '.join(outside)}")
    if missing:
        print(f"✗ {len(browser)} browser tests did not run: {missing} was not found")
    kinds = sum(n.startswith("syntax") for n, _, _ in jobs)
    print(f"{'✗' if failed or missing or unknown or outside else '✓'} {len(jobs) - failed - len(outside)} of {len(jobs)} passed "
          f"({kinds} syntax, {len(jobs) - kinds} tests) in {time.monotonic() - start:.0f}s")
    return 1 if failed else 2 if missing or unknown or outside else 0


if __name__ == "__main__":
    sys.exit(main())
