#!/usr/bin/env python3
"""Check a change in one command: syntax, the related unit tests, node tests and browser tests, in parallel.

Only failures are printed (a few lines each, with the path of the full log), so an AI does not spend its context on
passing output, nor on finding playwright-core, a browser and a test server by hand.

  python3 tests/verify.py app/js/features/chat-toc.js tools/agents.py    changed files: syntax + related tests
  python3 tests/verify.py chat-list test_agents tests/md-blocks.browser.cjs    tests by name
  python3 tests/verify.py '*.test.cjs'     every test of one kind (node tests: no browser and no server)
  python3 tests/verify.py --changed        every uncommitted file (another session's changes are included)
  python3 tests/verify.py --list <names>   show what would run
  python3 tests/verify.py --outside [names]    browser tests on real ports (tests/verify_outside.py): run it outside a command
                                           sandbox. Without names, the tests that say '// Outside:' at their top
  python3 tests/verify.py --fetch          download the Chrome and VS Code that two of them need, to a temporary folder

No test sees your own workspace: BRIDGE_HOME is a throwaway copy of template/workspace. A browser test says what it needs
in the comment at its top (docs/code-structure.md):
  // Server: tests/docs-embed-server.py       a server other than the usual one, or its options
  // Setup: pack on skin-aurora --yes         tasks.py commands run in the throwaway workspace first (one per line)
  // Outside: a terminal                      what makes only --outside check all of it
  // Needs: Chrome for Testing                a tool from --fetch: only --outside runs the test, once the tool is there
  // Args: {workspace}/data/trend-watch - --builtin    what follows the browser; {workspace}: your own, to read from

Browser tests run without a port (tests/pipe-fixture.cjs), so parallel runs and other sessions do not collide and a
command sandbox can run them. All sessions together run only a few at a time (tests/browser_slot.py).
This does not replace tools/release.py prepush, which runs everything before a push.
Exit code: 0 all passed, 1 something failed, 2 something could not be checked (no such test, a missing tool,
or a test that cannot run this way).
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
from functools import lru_cache
import os
import re
import shlex
import shutil
import signal
import site
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP = HERE.parent
sys.path[:0] = [str(APP / "tools"), str(HERE)]

import browser_slot  # noqa: E402
import prepush  # noqa: E402
import verify_outside  # noqa: E402

UNIT, BROWSER, NODE = "test_*.py", "*.browser.cjs", "*.test.cjs"
KINDS = (UNIT, BROWSER, NODE)
PHOTOS = "guide-shots"   # guide-shots*.browser.cjs overwrite the photos of the guide: run by hand, never as a check
RELATED_MAX = 12   # related tests per changed file; the rest is named, never dropped silently
SHOWN = 12         # lines of one failure
PACKS = "tests/pack-browser-server.py"   # serves BRIDGE_HOME as it is: only ever a throwaway workspace
SERVERS = {"8770": f"{PACKS} serve 8770"}   # default origin in a test → the server it expects; others use browser-launch.cjs's
VIEWER = "tests/code-viewer-server.py"
OUTSIDE = re.compile(r"No answer in 30s: .*cannot pass the pipe|download\.\w+: canceled|page\.pdf: Protocol error|ERR_ACCESS_DENIED at http://127\.")   # what a run without a port, or inside a command sandbox, cannot do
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


def child_env(home: Path) -> dict[str, str]:
    """What a test may inherit: never your own workspace, nor the tokens of the chat this runs in."""
    kept = {k: v for k, v in os.environ.items() if not k.startswith("DAYSHIRUBE_") or k.startswith(("DAYSHIRUBE_TEST_", "DAYSHIRUBE_PIPE_"))}
    return {**kept, "BRIDGE_HOME": str(home)}


def make_home(home: Path, setup: list[str] = ()) -> Path:
    """A new workspace as tools/setup.py leaves it, then the commands a test asks for."""
    shutil.copytree(APP / "template/workspace", home)
    first = "import sys; from pathlib import Path; sys.path.insert(0, 'tools'); import packs; packs.initialize_workspace(Path(sys.argv[1]))"
    with tempfile.TemporaryDirectory(prefix="v-") as own:   # a home of its own: the commands read the AI's session history there, and yours is long
        env = {**child_env(home), "HOME": own, "USERPROFILE": own, "PYTHONUSERBASE": site.getuserbase()}
        for cmd in ([sys.executable, "-B", "-c", first, str(home)], *([sys.executable, "-B", "tools/tasks.py", *shlex.split(line)] for line in setup)):
            done = subprocess.run(cmd, cwd=APP, env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=60)
            if done.returncode:
                raise RuntimeError(f"Setup failed: {' '.join(cmd[2:])}\n{(done.stderr or done.stdout)[-600:]}")
    return home


def declared(path: Path, word: str) -> list[str]:
    top = "\n".join(path.read_text(encoding="utf-8").splitlines()[:15])
    return [x.strip() for x in re.findall(rf"^// {word}: (.+)$", top, re.M)]


def tool_job(path: Path, cmd: list[str], env: dict[str, str]) -> tuple[list[str], dict[str, str]] | None:
    """The job of a test with '// Needs:' on the tool it names, or None when the tool is not here."""
    for needs in declared(path, "Needs"):
        found = verify_outside.find_tool(needs)
        if not found:
            return None
        if verify_outside.CHROME in needs:
            cmd = [*cmd[:3], found, *cmd[4:]]
        else:
            env = {**env, "VERIFY_WEB": found}
    return cmd, env


def browser_job(path: Path, core: str, shell: str) -> tuple[list[str], dict[str, str]]:
    """The command and environment of a browser test. What the third argument means is read from the test itself."""
    text = path.read_text(encoding="utf-8")
    env = {"DAYSHIRUBE_TEST_PIPE": "1", "PYTHONUSERBASE": site.getuserbase()}   # tests that switch HOME still find yaml
    args = [prepush.find_node(), str(path), core, shell]
    port = re.search(r"argv\[4\]\s*(?:\|\||\?\?)\s*['\"`]https?://[\w.]+:(\d+)", text)
    top = "\n".join(text.splitlines()[:15])
    pack = (re.search(r"path\.resolve\(process\.argv\[4\]\)", text) and re.search(r"packs/([a-z0-9-]+)", text)
            or re.search(r"<([a-z0-9-]+) パックのフォルダ>", top))
    server, given = declared(path, "Server"), declared(path, "Args")
    if "URL を省くと" in top:   # makes its own workspace
        pass
    elif given:
        homes = [Path(os.environ["BRIDGE_HOME"])] if os.environ.get("BRIDGE_HOME") else sorted(APP.parent.glob("*workspace*"))
        args += [x.replace("{workspace}", str(homes[0] if homes else "missing")) for x in shlex.split(given[0])]
    elif server:
        args.append(f"http://127.0.0.1:{8976 if VIEWER in server[0] or not port else port.group(1)}")   # the viewer answers on its own port only
        env["DAYSHIRUBE_PIPE_SERVER"] = server[0]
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


@lru_cache(maxsize=1)
def documentation_consumers() -> dict[str, list[Path]]:
    """Index explicit document references once even for a large move."""
    refs: dict[str, list[Path]] = {}
    for pattern in KINDS:
        for test in sorted(HERE.glob(pattern)):
            for name in set(re.findall(r"(?:docs|rules)/[\w./-]+\.md", test.read_text(encoding="utf-8"))):
                refs.setdefault(name, []).append(test)
    return refs


def related(name: str) -> tuple[list[Path], list[Path]]:
    """Tests about a changed file: named after it, or loading it. Returns (to run, left out because there are too many)."""
    path = APP / name
    stem = re.sub(r"^\d+_", "", path.stem)
    if path.parent == HERE:
        return ([path] if any(path.match(kind) for kind in KINDS) else []), []
    documentation = path.suffix == ".md" and (name.startswith(("docs/", "rules/")) or name in {"README.md", "README.ja.md", "CLAUDE.md"})
    check = HERE / "test_documentation.py"
    if documentation and name.split("/")[0] in ("docs", "rules") and name.count("/") >= 2:
        # New topic pages share names with unrelated browser tests. Keep explicit consumers.
        found = [check, *(t for t in documentation_consumers().get(name, []) if t != check)]
        return found[:RELATED_MAX], found[RELATED_MAX:]
    unit = sorted(HERE.glob(UNIT))
    if path.suffix == ".py":
        word = re.compile(rf"\bimport {re.escape(stem)}\b|\bfrom {re.escape(stem)} import|\bimport [\w, ]*\b{re.escape(stem)}\b|{re.escape(path.name)}")
        named = [t for t in unit if t.stem == f"test_{stem}" or t.stem.startswith(f"test_{stem}_")]
        found = [*named, *(t for t in unit if t not in named and word.search(t.read_text(encoding="utf-8")))]
    else:
        dash = stem.replace("_", "-")
        screens = [*sorted(HERE.glob(NODE)), *sorted(HERE.glob(BROWSER))]   # node tests first: they take no time
        parent = path.parent.name
        names = {dash, f"{parent}-{dash}"}
        found = [t for t in screens if t.name.split(".")[0] in names or any(t.name.startswith(n + "-") for n in names)]
        rel = path.relative_to(APP).parts
        inside = rel[0] == "packs" and len(rel) > 2   # a pack's screen is tested as a whole
        word = re.compile(rf"packs/{re.escape(rel[1])}\b" if inside else rf"(?<![\w-]){re.escape(path.name)}")
        found = [] if inside else found
        found += [t for t in [*screens, *unit] if t not in found and word.search(t.read_text(encoding="utf-8"))]
    if documentation and check not in found:
        return [check, *found[:RELATED_MAX]], found[RELATED_MAX:]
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
        base = word.removeprefix("tests/").removeprefix("tests.").removesuffix(".py").removesuffix(".browser.cjs").removesuffix(".test.cjs")
        exact = [p for p in (HERE / f"{base}.py", HERE / f"test_{base}.py", HERE / f"{base}.test.cjs", HERE / f"{base}.browser.cjs") if p.is_file()]
        kinds = [kind for kind in KINDS if word.endswith(kind.split("*")[1])] or KINDS   # '*.test.cjs' is one kind, 'memo-*' any
        hits = exact or [p for pattern in kinds for p in sorted(HERE.glob(pattern)) if any(c in base for c in "*?") and p.match(base + p.name[len(p.name.split(".")[0]):])]
        tests += hits
        if not hits:
            unknown.append(word)
    photos = [t.name for t in dict.fromkeys(tests) if t.name.startswith(PHOTOS)]
    if photos:
        notes.append("not run, because they retake the photos of the guide: " + " ".join(photos))
    return list(dict.fromkeys(files)), [t for t in dict.fromkeys(tests) if t.name not in photos], notes, unknown


@lru_cache(maxsize=None)
def say_once(text: str) -> None:
    print("· " + text, flush=True)


def run(cmd: list[str], env: dict[str, str], timeout: int, log: Path, outside: bool = False) -> tuple[int, float]:
    if not env:
        return run_now(cmd, env, timeout, log, outside)
    with browser_slot.slot(say_once):   # a browser test: waiting for other sessions does not count as its time
        return run_now(cmd, {**env, browser_slot.HELD: "1"}, timeout, log, outside)


def run_now(cmd: list[str], env: dict[str, str], timeout: int, log: Path, outside: bool) -> tuple[int, float]:
    start = time.monotonic()
    home = log.parent / "home"
    setup = declared(Path(cmd[1]), "Setup") if cmd[1].endswith(".cjs") and env else []
    if outside and env:
        return verify_outside.run(cmd, env, timeout, log, lambda folder: make_home(folder, setup))
    if setup or env.get("DAYSHIRUBE_PIPE_SERVER", "").startswith(PACKS):   # its server writes to the workspace: one of its own
        home = log.with_suffix(".home")
        try:
            make_home(home, setup)
        except (RuntimeError, subprocess.TimeoutExpired) as error:
            log.write_text(str(error), encoding="utf-8")
            return 1, time.monotonic() - start
    with log.open("wb") as out:
        proc = subprocess.Popen(cmd, cwd=APP, env={**child_env(home), **env}, stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT,
                                start_new_session=os.name != "nt")
        try:
            code = proc.wait(timeout)
        except subprocess.TimeoutExpired:
            code = -1
        finally:   # a browser or a test server must not outlive its test
            verify_outside.end(proc)
            if home.suffix == ".home":
                shutil.rmtree(home, ignore_errors=True)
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
    ap.add_argument("--timeout", type=int, default=300, help="seconds for one test (the longest takes 170 alone)")
    ap.add_argument("--jobs", type=int, help="tests at the same time (default: half the processor cores, 6 at most; 3 with --outside)")
    ap.add_argument("--outside", action="store_true", help="browser tests on real ports; without names, those that need it")
    ap.add_argument("--fetch", action="store_true", help="download the tools of the tests that say '// Needs:'")
    a = ap.parse_args()
    a.jobs = a.jobs or max(2, min(3 if a.outside else 6, (os.cpu_count() or 4) // 2))
    if a.fetch:
        core, node = find_playwright(), prepush.find_node()
        if not core or not node:
            print("✗ playwright-core or node was not found")
            return 2
        return verify_outside.fetch(node, core)
    if a.outside and not a.list and not verify_outside.ports_work():
        print("✗ --outside needs real ports, which this command may not open. Run it outside the command sandbox.")
        return 2
    words = a.what + ([n for n, code in prepush._status().items() if "D" not in code and (APP / n).is_file()] if a.changed else [])
    if a.outside and not words:
        words = [t.name for t in sorted(HERE.glob(BROWSER)) if declared(t, "Outside") or declared(t, "Needs")]
        words = [f"tests/{name.removesuffix('.browser.cjs')}" for name in words]
    files, tests, notes, unknown = resolve(words)
    for word in unknown:
        print(f"? {word}: no such file or test")
    if not files and not tests:
        print("Nothing to check. Give changed files or test names (see --help).")
        return 2
    jobs: list[tuple[str, list[str], dict[str, str]]] = [(f"syntax {f.relative_to(APP)}", cmd, {}) for f in files if (cmd := syntax_job(f))]
    jobs += [(t.stem, [sys.executable, "-B", "-W", "ignore", "-m", "unittest", "discover", "-s", "tests", "-p", t.name], {}) for t in tests if t.suffix == ".py"]
    scripts, browser = ([t for t in tests if t.match(kind)] for kind in (NODE, BROWSER))
    if prepush.find_node():
        jobs += [(t.stem, [prepush.find_node(), "--test-reporter=spec", str(t)], {}) for t in scripts]
        scripts = []
    missing, no_tool = "", [t.name[:-len(".browser.cjs")] for t in browser if declared(t, "Needs")]
    if browser:
        core = find_playwright()
        missing = "" if core and prepush.find_node() else "node" if core else "playwright-core (set PLAYWRIGHT_CORE to its folder)"
        if not missing:
            shell = find_browser()
            for t in browser:
                name, job = t.name[:-len(".browser.cjs")], browser_job(t, core, shell)
                if name in no_tool and a.outside and (job := tool_job(t, *job)):
                    no_tool.remove(name)
                if name not in no_tool:
                    jobs.append((name, *job))
    if a.list:
        for name, cmd, _ in jobs:
            print(name, "" if name.startswith("syntax") else " ".join(cmd[4:] if cmd[0].endswith("node") else []))
        print("\n".join(notes + [f"{name}: its tool is not here (--fetch)" if a.outside else f"{name}: only with --outside" for name in no_tool]))
        return 0
    logs = Path(tempfile.mkdtemp(prefix="verify-"))
    make_home(logs / "home")
    failed, skipped, again, outside, start = 0, 0, [], [], time.monotonic()
    outside += no_tool if not missing else []
    with cf.ThreadPoolExecutor(a.jobs) as pool:
        going = {pool.submit(run, cmd, env, a.timeout, logs / (re.sub(r"[^\w.-]+", "_", name) + ".log"), a.outside): name for name, cmd, env in jobs}
        for done in cf.as_completed(going):
            name, (code, sec) = going[done], done.result()
            log = logs / (re.sub(r"[^\w.-]+", "_", name) + ".log")
            if code and any(j[0] == name and j[2] for j in jobs):
                again.append(name)   # a browser test: run it alone before calling it broken
            elif code:
                failed += 1
                report(name, sec, log, code, a.timeout)
            else:
                m = re.search(r"skipped=(\d+)", log.read_text(encoding="utf-8", errors="replace")[-300:])
                skipped += int(m.group(1)) if m else 0
    for name, cmd, env in [j for j in jobs if j[0] in again]:
        log = logs / f"{name}.second.log"
        code, sec = run(cmd, env, a.timeout, log, a.outside)
        if code and not a.outside and (OUTSIDE.search(log.read_text(encoding="utf-8", errors="replace")) or ".xterm" in Path(cmd[1]).read_text(encoding="utf-8")):
            outside.append(name)
        elif code:
            failed += 1
            report(name, sec, log, code, a.timeout)
        else:
            notes.append(f"{name}: failed in parallel, passed alone (unstable; first failure: {logs / (name + '.log')})")
    shutil.rmtree(logs / "home", ignore_errors=True)
    for note in notes:
        print("· " + note)
    if skipped:
        print(f"· {skipped} unit tests were skipped (some only run outside a command sandbox)")
    if outside and a.outside:
        print(f"! not checked, their tools are not here (python3 tests/verify.py --fetch): {' '.join(outside)}")
    elif outside:
        print(f"! not checked, they need a real port, a terminal or another browser. Outside a command sandbox: python3 tests/verify.py --outside {' '.join(outside)}")
    if scripts:
        missing = missing or "node"
        print(f"✗ {len(scripts)} node tests did not run: node was not found")
    if missing and browser:
        print(f"✗ {len(browser)} browser tests did not run: {missing} was not found")
    kinds = sum(n.startswith("syntax") for n, _, _ in jobs)
    print(f"{'✗' if failed or missing or unknown or outside else '✓'} {len(jobs) - failed - len(outside)} of {len(jobs)} passed "
          f"({kinds} syntax, {len(jobs) - kinds} tests) in {time.monotonic() - start:.0f}s")
    return 1 if failed else 2 if missing or unknown or outside else 0


if __name__ == "__main__":
    sys.exit(main())
