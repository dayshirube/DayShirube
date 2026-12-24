"""Notice outdated AI CLIs (Claude Code, Codex, Antigravity) and update them the way they were installed.

DayShirube runs these CLIs in the background, so the update notices they print in a terminal are never seen.
Once a day the public npm metadata is read (nothing about the user is sent) and compared with the installed version.
Nothing is updated without a click: start() and start_all() run only from Settings → AI and the connection drawer
(app/js/features/cli-updates.js).

How each install is updated:
  app      bundled with the Claude / ChatGPT desktop app -> open the app, which updates itself
  brew     Homebrew cask or formula -> brew upgrade
  npm      global npm package -> npm install -g into the same prefix
  winget   WinGet (Claude Code) -> winget upgrade
  managed  standalone Codex installed by DayShirube -> the release verified with this DayShirube (codex_setup.PINNED)
  self     anything else -> the CLI's own `update` command
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path, PurePath

AGENTS = ("claude", "codex", "antigravity")
LABELS = {"claude": "Claude Code", "codex": "Codex", "antigravity": "Antigravity"}
PACKAGES = {"claude": "@anthropic-ai/claude-code", "codex": "@openai/codex"}   # Antigravity has no public version list
# Chats rely on features added in this version (docs/agents.md: permissions.denyInsteadOfPrompting).
MINIMUM = {"claude": "2.1.319"}
BEHIND_DAYS = 7          # these CLIs ship almost daily, so only speak up after falling a week behind
KEEP_DAYS = 365
CHECK_SECONDS = 24 * 60 * 60
RETRY_SECONDS = 60 * 60
UPDATE_TIMEOUT = 15 * 60
KIND = "cli-update"

_LOCK = threading.Lock()
_CHECK_LOCK = threading.Lock()
_RUN_LOCK = threading.Lock()   # one update at a time: Homebrew and npm do not like company
_JOBS: dict[str, dict] = {}
_VERSIONS: dict[tuple, str] = {}


def version_key(version: str | None) -> tuple | None:
    m = re.match(r"(\d+)\.(\d+)\.(\d+)(-)?", str(version or ""))
    return (int(m[1]), int(m[2]), int(m[3]), m[4] is None) if m else None   # a prerelease sorts before its release


def find_bin(agent: str) -> str | None:
    if agent == "claude":
        import claude_setup
        return claude_setup.find_bin()
    if agent == "codex":
        import codex_setup
        return codex_setup.find_bin()
    import agy_stats
    return agy_stats.find_bin()


def installed_version(exe: str) -> str | None:
    """`--version`, remembered until the executable changes."""
    try:
        real = Path(exe).resolve()
        stat = real.stat()
        key = (str(real), stat.st_mtime_ns, stat.st_size)
        if key not in _VERSIONS:
            out = subprocess.run([exe, "--version"], capture_output=True, text=True, timeout=20, stdin=subprocess.DEVNULL).stdout
            m = re.search(r"\b\d+\.\d+\.\d+(?:-[\w.]+)?", out)
            if not m:
                return None
            _VERSIONS[key] = m[0]
        return _VERSIONS[key]
    except (OSError, subprocess.SubprocessError):
        return None


def _after(parts: tuple, name: str) -> str:
    i = parts.index(name)
    return parts[i + 1] if i + 1 < len(parts) else ""


def plan(agent: str, exe: str, real: PurePath | None = None) -> dict:
    """{method, argv, app?, cask?}. argv is None when DayShirube cannot run the update itself."""
    real = real or Path(exe).resolve()
    parts = real.parts
    if agent == "codex":
        import codex_setup
        if codex_setup.is_managed(exe):
            return {"method": "managed", "argv": None}
    if "Claude" in parts and "claude-code" in parts and "claude.app" in parts:
        return {"method": "app", "app": "Claude", "argv": ["/usr/bin/open", "-a", "Claude"]}
    bundle = next((i for i, p in enumerate(parts) if p in ("ChatGPT.app", "Codex.app")), None)
    if bundle is not None:
        return {"method": "app", "app": parts[bundle].removesuffix(".app"),
                "argv": ["/usr/bin/open", "-a", str(type(real)(*parts[:bundle + 1]))]}
    for folder, flag in (("Caskroom", ["--cask"]), ("Cellar", [])):
        if folder in parts:
            name = _after(parts, folder)
            brew = type(real)(*parts[:parts.index(folder)]) / "bin" / "brew"
            return {"method": "brew", "cask": name, "argv": [str(brew), "upgrade", *flag, name]}
    if "node_modules" in parts and agent in PACKAGES:
        root = type(real)(*parts[:parts.index("node_modules")])
        prefix = root.parent if root.name == "lib" else root
        npm = prefix / "bin" / "npm"
        npm = str(npm) if Path(npm).is_file() else shutil.which("npm")
        return {"method": "npm", "argv": [npm, "install", "-g", "--prefix", str(prefix), PACKAGES[agent] + "@latest"] if npm else None}
    if any(p.casefold() == "winget" for p in parts):
        return {"method": "winget", "argv": ["winget", "upgrade", "--id", "Anthropic.ClaudeCode", "--exact", "--disable-interactivity",
                                             "--accept-source-agreements", "--accept-package-agreements"] if agent == "claude" else None}
    return {"method": "self", "argv": [exe, "update"]}


# ---- published versions ----
def _cache_file(folder: Path) -> Path:
    return folder / "cli_updates.json"


def load(folder: Path) -> dict:
    try:
        data = json.loads(_cache_file(folder).read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def releases(meta: dict, now: dt.datetime | None = None) -> dict:
    """{latest, stable, dates: {version: published}} for regular releases that were not withdrawn."""
    now = now or dt.datetime.now(dt.timezone.utc)
    times, dates = meta.get("time") or {}, {}
    for version, info in (meta.get("versions") or {}).items():
        key = version_key(version)
        if not key or not key[3] or (info or {}).get("deprecated") or version not in times:
            continue
        if now - dt.datetime.fromisoformat(times[version].replace("Z", "+00:00")) <= dt.timedelta(days=KEEP_DAYS):
            dates[version] = times[version]
    tags = meta.get("dist-tags") or {}
    return {"latest": tags.get("latest"), "stable": tags.get("stable"), "dates": dates}


def check(folder: Path) -> bool:
    """Read the published versions. Keeps the previous result for a package that cannot be read."""
    with _CHECK_LOCK:
        return _check(folder)


def _check(folder: Path) -> bool:
    import deps
    data = load(folder)
    packages, complete = dict(data.get("packages") or {}), True
    for agent, package in PACKAGES.items():
        if not find_bin(agent):
            continue
        try:
            packages[agent] = releases(deps.npm_meta(package))
        except Exception as error:   # offline, proxy, unexpected data
            complete = False
            sys.stderr.write(f"CLI update check failed ({agent}): {type(error).__name__}\n")
    data["packages"] = packages
    if complete:
        data["checked_at"] = time.time()
    folder.mkdir(parents=True, exist_ok=True)
    tmp = _cache_file(folder).with_suffix(".tmp")
    tmp.write_text(json.dumps(data), encoding="utf-8")
    tmp.replace(_cache_file(folder))
    return complete


# ---- state shown on screen ----
def compare(agent: str, version: str | None, how: dict, published: dict, now: dt.datetime | None = None) -> dict:
    """{latest, newer, behind, required}. newer: a later version exists. behind: that has been so for BEHIND_DAYS."""
    now = now or dt.datetime.now(dt.timezone.utc)
    current = version_key(version)
    minimum = version_key(MINIMUM.get(agent))
    required = bool(current and minimum and current < minimum)
    out = {"latest": None, "newer": False, "behind": required, "required": required, "minimum": MINIMUM.get(agent)}
    if how["method"] == "managed":
        import codex_setup
        latest = codex_setup.PINNED
    else:
        # The plain Homebrew cask follows the stable channel, about a week behind.
        latest = (published.get("stable") if how.get("cask") == "claude-code" else None) or published.get("latest")
    target = version_key(latest)
    if not current or not target:
        return out
    if how["method"] == "app":   # the desktop app ships its own prereleases of the same version
        current = (*current[:3], True)
    out["latest"], out["newer"] = latest, current < target
    if out["newer"]:
        if how["method"] == "managed":
            out["behind"] = True
        else:
            missed = [date for v, date in (published.get("dates") or {}).items() if current < version_key(v) <= target]
            since = min((dt.datetime.fromisoformat(d.replace("Z", "+00:00")) for d in missed), default=None)
            out["behind"] = since is not None and now - since >= dt.timedelta(days=BEHIND_DAYS)
        out["behind"] = out["behind"] or required
    return out


def status(folder: Path, agent: str) -> dict | None:
    if agent not in AGENTS:
        return None
    exe = find_bin(agent)
    if not exe:
        return None
    how = plan(agent, exe)
    version = installed_version(exe)
    data = load(folder)
    with _LOCK:
        job = dict(_JOBS.get(agent) or {})
    if job.get("state") in ("failed", "unchanged") and job["from"] != version:
        job = {}   # updated some other way since then
    return {"agent": agent, "version": version, "method": how["method"], "app": how.get("app"),
            "can_update": how["method"] == "managed" or bool(how["argv"]),
            **compare(agent, version, how, (data.get("packages") or {}).get(agent) or {}),
            "job": job or None}


def overview(folder: Path) -> dict:
    return {agent: row for agent in AGENTS if (row := status(folder, agent))}


# ---- update ----
def _run_update(agent: str, exe: str, how: dict) -> str:
    if how["method"] == "managed":
        import codex_setup
        lines: list[str] = []
        codex_setup.install(codex_setup.PINNED, log=lines.append)
        return "\n".join(lines)
    argv = how["argv"]
    env = dict(os.environ)
    if Path(argv[0]).is_absolute():   # a server started from the desktop has a short PATH; npm needs its own node
        env["PATH"] = os.pathsep.join([str(Path(argv[0]).parent), env.get("PATH", "")])
    result = subprocess.run(argv, capture_output=True, text=True, encoding="utf-8", errors="replace",
                            timeout=UPDATE_TIMEOUT, stdin=subprocess.DEVNULL, env=env, cwd=Path.home())
    output = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", (result.stdout or "") + (result.stderr or "")).strip()
    if result.returncode:
        raise RuntimeError(output[-600:] or f"exit {result.returncode}")
    return output


def _work(agent: str, exe: str, how: dict, before: str | None) -> None:
    done = {"state": "done", "from": before}
    try:
        with _RUN_LOCK:
            _run_update(agent, exe, how)
        if how["method"] == "app":
            done["state"] = "opened"
        else:
            found = find_bin(agent)
            done["to"] = installed_version(found) if found else None
            if done["to"] == before:
                done["state"] = "unchanged"
    except subprocess.TimeoutExpired:
        done = {"state": "failed", "from": before, "error": "timeout"}
    except Exception as error:
        done = {"state": "failed", "from": before, "error": str(error)[-600:]}
    if done["state"] == "failed" and how["argv"]:
        done["command"] = subprocess.list2cmdline(how["argv"]) if sys.platform == "win32" else shlex.join(how["argv"])
    with _LOCK:
        _JOBS[agent] = done


def uses_cli(agent: str, chat_agent: str) -> bool:
    """Whether a chat connection (claude-…, codex-…, bridge-ai) runs this CLI."""
    return chat_agent == agent or chat_agent.startswith(agent + "-") or (agent == "codex" and chat_agent == "bridge-ai")


def start(folder: Path, agent: str, running=()) -> dict:
    """Start the update in the background. running: the connections of the chats in progress."""
    if agent not in AGENTS:
        raise ValueError("Unknown CLI")
    exe = find_bin(agent)
    if not exe:
        raise ValueError("CLI を検出できませんでした。接続画面で探し直してください。")
    how = plan(agent, exe)
    if how["method"] != "managed" and not how["argv"]:
        raise ValueError("この入れ方の CLI は、ここから更新できません")
    if how["method"] != "app" and any(uses_cli(agent, chat) for chat in running):
        raise ValueError("この AI のチャットが動いています。終わってから更新してください")
    before = installed_version(exe)
    with _LOCK:
        if (_JOBS.get(agent) or {}).get("state") != "running":
            _JOBS[agent] = {"state": "running"}
            threading.Thread(target=_work, args=(agent, exe, how, before), name=f"cli-update-{agent}", daemon=True).start()
    return status(folder, agent)


def start_all(folder: Path, running=()) -> dict:
    """Look for new versions now, then start every update that is due.

    {checked, started: [agent], refused: {agent: reason}, rows}. checked is False when the published versions could not be read."""
    checked = check(folder)
    started, refused = [], {}
    for agent, row in overview(folder).items():
        unknown = agent not in PACKAGES   # no public version list: its own command looks for a new version
        if not row["can_update"] or not (row["newer"] or row["required"] or unknown):
            continue
        try:
            start(folder, agent, running)
            started.append(agent)
        except ValueError as error:
            refused[agent] = str(error)
    return {"checked": checked, "started": started, "refused": refused, "rows": overview(folder)}


# ---- daily check ----
def notify(folder: Path, rows: dict) -> None:
    """One bell notice per installed version, plus one when it is too old for DayShirube."""
    import notification_history as history
    items = []
    for agent, row in rows.items():
        if row["behind"]:
            level = "required" if row["required"] else "behind"
            target = row["latest"] or row["minimum"]
            items.append((history.event_id(KIND, agent, row["version"], level), KIND,
                          f"{LABELS[agent]} {row['version']} → {target}", agent))
    if items:
        history.record(folder, items)


def tick(folder: Path) -> bool:
    checked = load(folder).get("checked_at") or 0
    complete = 0 <= time.time() - checked < CHECK_SECONDS or check(folder)
    notify(folder, overview(folder))
    return complete


def loop(folder: Path, quiet=lambda: False) -> None:
    time.sleep(30)
    while True:
        try:
            if not quiet():
                tick(folder)
        except Exception as error:
            sys.stderr.write(f"CLI update check failed: {type(error).__name__}: {error}\n")
        time.sleep(RETRY_SECONDS)


if __name__ == "__main__":
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        check(Path(tmp))
        print(json.dumps(overview(Path(tmp)), ensure_ascii=False, indent=1))
