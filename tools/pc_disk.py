"""What fills the disk: the "Disk" tab of the PC screen (/api/pc/disk).

  python3 tools/pc_disk.py            measure this computer and print the largest places

- The first measurement runs only when asked. After that it repeats once a week (tools/pc_tidy.py), unless switched off.
- Several `du` processes share the work at low priority; Windows without `du` walks with scandir.
- Read-only: nothing is deleted from here. Only sizes of folders of 50 MB or more are kept, in .bridge/pc-disk.json.
- The page can ask only for folders found by the last measurement, never for an arbitrary path.
"""
from __future__ import annotations

import datetime as dt
import json
import logging
import os
import re
import shutil
import stat
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import pc_disk_history
import wsl_env

WORKERS = 4
SPLIT = 3               # levels listed here before `du` takes over, so that one large folder does not hold up the rest
DEPTH = 3               # levels `du` reports below that
KEEP_KB = 50 * 1024
HOT_KB = 1024 * 1024
HOT_MAX = 14
BATCH = 8
CHECK_EVERY = 3600
LOG = logging.getLogger(__name__)
BASELINE = dt.timedelta(hours=20)   # measuring twice in a row must not wipe out the older figures to compare with
# Listing a cloud folder can make macOS download it
SKIP = ("Library/CloudStorage", "Library/Mobile Documents")

# What a folder is, and how to approach it. First match wins; paths are matched with "~" for the home folder and "/".
#   redo: made or downloaded again when needed / app: tidy up in the app that owns it / check: look inside first / system: leave alone
KINDS = [(re.compile(p, re.I), kind, care) for p, kind, care in (
    (r"^~/(Movies|Videos)$|/packs/[^/]+/films$", "video", "check"),
    (r"/\.bridge/[^/]+/models$|^~/(\.ollama/models|\.lmstudio/models|\.cache/huggingface/hub|\.cache/dayshirube/[^/]*(tts|whisper|irodori)[^/]*)$", "models", "check"),
    (r"^~/\.tart/cache$", "cache", "redo"),
    (r"^~/(\.tart/vms|Parallels|Virtual Machines\.localized)$|\.(utm|pvm|vmwarevm)$|/vm_bundles$|^~/AppData/Local/wsl$|^~/AppData/Local/Packages/[^/]*(Ubuntu|Debian|SUSE|Kali)[^/]*$|^~/Library/Containers/com\.utmapp\.UTM$", "vm", "app"),
    (r"^~/Library/(Group Containers/[^/]*orbstack[^/]*|Containers/com\.docker\.docker)$|^~/\.(colima|lima|orbstack|docker)$|^/var/lib/docker$|^~/AppData/Local/Docker$", "container", "app"),
    (r"^~/Library/Developer/CoreSimulator$|^/Library/Developer/CoreSimulator$|/AssetsV2/[^/]*SimulatorRuntime$", "simulator", "app"),
    (r"/DerivedData$", "build", "redo"),
    (r"/(node_modules|\.venv|venv)$", "packages", "redo"),
    (r"^~/(Library/Caches|\.cache|\.npm|\.gradle|\.m2|\.cargo/registry|\.pnpm-store)$|^/Library/Caches$|^~/AppData/Local/(npm-cache|pip/cache|NuGet/v3-cache|Yarn/Cache)$", "cache", "redo"),
    (r"/\.?worktrees$", "worktree", "check"),
    (r"^~/\.(claude|codex)$", "ai", "check"),
    (r"/(dist|build|target|\.next)$", "build", "check"),
    (r"^~/(Music|Pictures)$", "media", "check"),
    (r"^/(private/)?tmp$|^~/AppData/Local/Temp$", "temp", "check"),
    (r"^[A-Z]:/\$Recycle\.Bin$", "trash", "check"),
    (r"^~/Downloads$", "downloads", "check"),
    (r"\.app$|^[A-Z]:/Program Files( \(x86\))?/[^/]+$", "application", "app"),
    (r"^/(private/)?var(/|$)|^/(Library|usr|System)(/|$)|^[A-Z]:/(Windows|ProgramData)(/|$)", "system", "system"),
)]


def roots() -> list[Path]:
    home = Path.home()
    if sys.platform == "darwin":
        found = [home, Path("/Applications"), Path("/Library"), Path("/private/var"), Path("/private/tmp"), Path("/opt"), Path("/usr/local"),
                 Path("/System/Volumes/Data/System/Library/AssetsV2")]   # simulators, voices and models that macOS downloads
    elif os.name == "nt":
        drive = Path(home.anchor)
        found = [home, *(drive / n for n in ("Program Files", "Program Files (x86)", "ProgramData", "Windows"))]
    else:
        found = [home, Path("/usr"), Path("/var"), Path("/tmp"), Path("/opt")]
    return [p for p in found if p.is_dir()]


def usage() -> dict:
    data = Path("/System/Volumes/Data")
    u = shutil.disk_usage(data if data.is_dir() else Path.home())
    return {"total": u.total // 1024, "free": u.free // 1024, "used": (u.total - u.free) // 1024}


def _file_kb(st: os.stat_result) -> float:
    blocks = getattr(st, "st_blocks", None)
    return st.st_size / 1024 if blocks is None else blocks / 2


def offline(st: os.stat_result) -> bool:
    # Avoid enumerating junctions or hydrating cloud placeholders, even deep inside a batch.
    attrs = getattr(st, "st_file_attributes", 0)
    return bool(attrs & (stat.FILE_ATTRIBUTE_REPARSE_POINT | stat.FILE_ATTRIBUTE_OFFLINE | 0x40000 | 0x400000))


def _walk(path: str, depth: int, sizes: dict[str, float], dev: int) -> tuple[float, int]:
    """Sizes without `du` (Windows). Returns the size in KB and the number of unreadable places."""
    total, denied = 0.0, 0
    try:
        with os.scandir(path) as entries:
            for e in entries:
                try:
                    if e.is_symlink() or getattr(e, "is_junction", lambda: False)():
                        continue
                    st = e.stat(follow_symlinks=False)
                    if offline(st):
                        continue
                    if e.is_dir(follow_symlinks=False):
                        size, missed = _walk(e.path, depth - 1, sizes, dev)
                        total, denied = total + size, denied + missed
                    else:
                        total += _file_kb(st)
                except OSError:
                    denied += 1
    except OSError:
        denied += 1
    if depth >= 0:
        sizes[path] = total
    return total, denied


def _du(paths: list[str]) -> tuple[dict[str, float], int]:
    cmd = ["du", "-xk", "-d", str(DEPTH), *paths]
    if shutil.which("nice"):
        cmd = ["nice", "-n", "10", *cmd]
    r = subprocess.run(cmd, capture_output=True, text=True, errors="replace", stdin=subprocess.DEVNULL, env={**os.environ, "LC_ALL": "C"})
    sizes = {}
    for line in r.stdout.splitlines():
        kb, tab, path = line.partition("\t")
        if tab and kb.isdigit():
            sizes[path] = float(kb)
    return sizes, len(re.findall(r"not permitted|denied", r.stderr))


def measure(starts: list[Path], progress=lambda done, total: None) -> dict:
    """Sizes in KB of every folder of KEEP_KB or more under the starting folders."""
    sizes: dict[str, float] = {}
    loose: dict[str, float] = {}
    children: dict[str, list[str]] = {}
    units: list[str] = []
    denied, skipped = 0, []
    skip = {os.path.normcase(str(Path.home() / s)) for s in SKIP}

    if os.name == "nt":
        skip.update(os.path.normcase(os.path.normpath(os.environ[key]))
                    for key in ("OneDrive", "OneDriveConsumer", "OneDriveCommercial") if os.environ.get(key))

    def split(path: str, level: int, dev: int) -> None:
        nonlocal denied
        loose[path], children[path] = 0.0, []
        try:
            entries = list(os.scandir(path))
        except OSError:
            denied += 1
            return
        for e in entries:
            try:
                if e.is_symlink() or getattr(e, "is_junction", lambda: False)():
                    continue
                st = e.stat(follow_symlinks=False)
                if os.path.normcase(e.path) in skip or offline(st):
                    skipped.append(e.path)
                    continue
                if not e.is_dir(follow_symlinks=False):
                    loose[path] += _file_kb(st)
                    continue
                if os.name != "nt" and st.st_dev != dev:   # another disk or a network folder
                    continue
            except OSError:
                denied += 1
                continue
            children[path].append(e.path)
            if level > 1:
                split(e.path, level - 1, dev)
            else:
                units.append(e.path)

    for s in starts:
        info = os.lstat(s)
        if offline(info):
            skipped.append(str(s))
            continue
        split(str(s), SPLIT if s == Path.home() else 1, info.st_dev)
    use_du = os.name != "nt" and shutil.which("du")
    batches = [units[i:i + BATCH] for i in range(0, len(units), BATCH)]

    def run(batch: list[str]) -> tuple[dict[str, float], int]:
        if use_du:
            return _du(batch)
        found: dict[str, float] = {}
        return found, sum(_walk(p, DEPTH, found, 0)[1] for p in batch)

    done = 0
    with ThreadPoolExecutor(WORKERS) as pool:
        for job in as_completed([pool.submit(run, b) for b in batches]):
            found, missed = job.result()
            sizes.update(found)
            denied += missed
            done += 1
            progress(done, len(batches))
    for path in sorted(children, key=len, reverse=True):   # deepest first: a folder is its files plus its folders
        sizes[path] = loose[path] + sum(sizes.get(c, 0) for c in children[path])
    keep = {str(s) for s in starts}
    return {"nodes": {p: round(kb) for p, kb in sizes.items() if kb >= KEEP_KB or p in keep},
            "roots": [str(s) for s in starts], "denied": denied, "skipped": skipped}


def _windows_side(path: str) -> str | None:
    """"C:/..." for a folder of Windows seen from WSL (/mnt/c/...)"""
    m = re.match(r"/mnt/([a-z])(/.*)?$", path) if wsl_env.is_wsl() else None
    return f"{m[1].upper()}:{m[2] or '/'}" if m else None


def full(name: str) -> str:
    """The path that short() stands for."""
    m = re.match(r"([A-Za-z]):[/\\](.*)$", name) if wsl_env.is_wsl() else None
    return f"/mnt/{m[1].lower()}/" + m[2].replace("\\", "/") if m else str(Path(name).expanduser())


def short(path: str) -> str:
    windows = _windows_side(path)
    if windows:
        return windows
    home = str(Path.home())
    rest = "~" + path[len(home):] if path == home or path.startswith(home + os.sep) else path
    return rest.replace("\\", "/").removeprefix("/System/Volumes/Data")   # the same folder, by the name people know


def kind_of(path: str) -> tuple[str, str]:
    s = short(path)
    if _windows_side(path):   # another home folder than ours, but the same kinds of folders
        s = re.sub(r"^[A-Z]:/Users/[^/]+", "~", s)
    return next(((kind, care) for pattern, kind, care in KINDS if pattern.search(s)), ("", ""))


def _tree(nodes: dict[str, int]) -> dict[str, list[str]]:
    tree: dict[str, list[str]] = {}
    for p in nodes:
        parent = os.path.dirname(p)
        if parent != p and parent in nodes:
            tree.setdefault(parent, []).append(p)
    for items in tree.values():
        items.sort(key=lambda p: -nodes[p])
    return tree


def hot(nodes: dict[str, int], starts: list[str], tree: dict[str, list[str]] | None = None) -> list[str]:
    """The largest places without overlaps: go down while a few large folders explain most of the size."""
    tree = _tree(nodes) if tree is None else tree
    out: list[str] = []

    def visit(path: str, top: bool) -> None:
        kind = kind_of(path)[0]
        big = [c for c in tree.get(path, []) if nodes[c] >= HOT_KB]
        if (kind and kind != "system") or (not top and sum(nodes[c] for c in big) < nodes[path] / 2):
            if nodes[path] >= HOT_KB:
                out.append(path)
            return
        for c in big:
            visit(c, False)

    for s in starts:
        if s in nodes:
            visit(s, _windows_side(s) is None)   # those of the C drive are ordinary folders
    return sorted(out, key=lambda p: -nodes[p])[:HOT_MAX]


class Disk:
    drive = ""
    name = "pc-disk.json"

    def __init__(self, gen: Path, workspace: Path, notify=lambda event: None):
        import pc_tidy
        self.tidy, self.choices, self.notify = pc_tidy, pc_tidy.Choices(workspace), notify
        self.file = Path(gen) / self.name
        self.history = pc_disk_history.History(self.file)
        self.lock = threading.Lock()
        self.running = False
        self.progress = 0.0
        self.error = ""

    def measure(self, step) -> dict:
        return measure(roots(), step)

    def usage(self) -> dict:
        return usage()

    def _load(self) -> dict:
        try:
            d = json.loads(self.file.read_text(encoding="utf-8"))
            return d if isinstance(d, dict) and isinstance(d.get("nodes"), dict) else {}
        except (OSError, ValueError):
            return {}

    def _begin(self) -> bool:
        with self.lock:
            if self.running:
                return False
            self.running, self.progress, self.error = True, 0.0, ""
            return True

    def start(self) -> None:
        if self._begin():
            threading.Thread(target=self.scan, name="pc-disk", daemon=True).start()

    def tick(self) -> None:
        """Only after the first requested scan. Check space hourly, folders weekly."""
        if not self.file.is_file() or not self.choices.load()["auto"]:
            return
        d = self._load()
        if not d:
            return
        weekly = None
        if self.tidy.due(d["at"]) and self._begin():
            self.scan()
            if not self.error:
                d = self._load()
                weekly = self.tidy.alert(d)
                current = d["disk"]
            else:
                current = self.usage()
        else:
            current = self.usage()
        if self.choices.load()["auto"]:
            event = self.history.record(current, weekly)
            if event:
                self.notify(event)

    def run(self, active=lambda: True) -> None:
        while True:
            try:
                if active():
                    self.tick()
            except Exception:   # one failed check must not stop the later ones
                LOG.warning("Disk monitoring failed", exc_info=True)
            time.sleep(CHECK_EVERY)

    def size_of(self, path: str) -> int | None:
        return (self._load().get("nodes") or {}).get(path)

    def keep(self, path: str, on: bool) -> None:
        kb = self.size_of(path)
        if kb is None:
            raise ValueError("This folder is not in the last measurement")
        self.choices.keep(path, kb) if on else self.choices.unkeep(path)

    def scan(self) -> None:
        def step(done: int, total: int) -> None:
            self.progress = done / max(1, total)

        try:
            began = time.monotonic()
            found = self.measure(step)
            old = self._load()
            prev = old.get("prev")
            if old and (not prev or dt.datetime.now().astimezone() - dt.datetime.fromisoformat(old["at"]) >= BASELINE):
                prev = {"at": old["at"], "nodes": old["nodes"], "used": old["disk"]["used"]}
            data = {"at": dt.datetime.now().astimezone().isoformat(timespec="seconds"), "seconds": round(time.monotonic() - began),
                    "disk": self.usage(), **found, "prev": prev}
            self.file.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.file.with_suffix(".tmp")
            tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, self.file)
        except Exception as ex:   # the page must learn that it ended, whatever happened
            self.error = str(ex) or type(ex).__name__
        finally:
            self.running = False

    def view(self, path: str = "") -> dict:
        state = {"scanning": self.running, "progress": round(self.progress, 3), "failed": self.error, "platform": sys.platform, "drive": self.drive,
                 "wsl": (os.environ.get("WSL_DISTRO_NAME") or "WSL") if wsl_env.is_wsl() else None}
        d, chosen = self._load(), self.choices.load()
        state["auto"] = chosen["auto"]
        if not d:
            return {**state, "disk": self.usage()}
        try:
            state["capacity"] = self.history.view(self.usage())
        except OSError:  # The saved folder survey remains usable if a drive is unavailable.
            pass
        nodes, starts, prev = d["nodes"], d["roots"], d.get("prev") or {}
        if path and path not in nodes:
            raise ValueError("This folder is not in the last measurement")
        tree, before = _tree(nodes), prev.get("nodes") or {}

        top = [p for p in starts if p in nodes]

        # Count only outer folders in each group, using the existing survey.
        groups = {"video": [], "models": [], "temp": []}
        for name in sorted(nodes):
            kind = kind_of(name)[0]
            if kind in groups and not any(name.startswith(p + os.sep) for p in groups[kind]):
                groups[kind].append(name)
        protected = groups["video"] + groups["models"]

        def item(p: str) -> dict:
            kind, care = kind_of(p)
            if care == "redo" and any(path.startswith(p + os.sep) for path in protected):
                care = "check"
            row = {"path": p, "name": short(p) if p in top and p != str(Path.home()) else os.path.basename(p) or p, "short": short(p), "kb": nodes[p], "kind": kind, "care": care, "more": bool(tree.get(p)),
                   "keep": self.tidy.kept(p, nodes, chosen["keep"])}
            if before:
                row["diff"] = nodes[p] - before.get(p, 0)
            return row

        state["groups"] = {kind: [item(p) for p in paths] for kind, paths in groups.items()}
        listed = tree.get(path, []) if path else sorted(top, key=lambda p: -nodes[p])
        total = nodes[path] if path else d["disk"]["used"]
        trail, p = [], path
        while p and p in nodes:
            trail.insert(0, {"path": p, "name": short(p) if p in top and p != str(Path.home()) else os.path.basename(p)})
            if p in top:
                break
            p = os.path.dirname(p)
        return {**state, "at": d["at"], "seconds": d["seconds"], "disk": d["disk"], "denied": d["denied"],
                "skipped": [short(s) for s in d.get("skipped") or []],
                "prev": {"at": prev["at"], "used": prev["used"]} if prev else None,
                "hot": [item(p) for p in hot(nodes, starts, tree)],
                "remake": self.tidy.remakeable(nodes, chosen["keep"], protected),
                "folder": {"path": path, "trail": trail, "kb": total, "items": [item(p) for p in listed],
                           "rest": max(0, total - sum(nodes[p] for p in listed))}}

    def reveal(self, path: str) -> None:
        if path not in (self._load().get("nodes") or {}) or not Path(path).is_dir():
            raise ValueError("This folder is not in the last measurement")
        if sys.platform == "darwin":
            try:
                subprocess.run(["/usr/bin/open", "-R", path], check=True, timeout=10)   # -R: show it, never launch an .app
            except subprocess.SubprocessError as ex:
                raise OSError("Could not open the folder") from ex
        elif os.name == "nt":
            from windows_host import EXPLORER
            subprocess.Popen([EXPLORER, "/select,", path])
        else:
            import open_file
            open_file.open_with_app(Path(path))


class WindowsDisk(Disk):
    """The C drive, seen from WSL."""
    drive = "c"
    name = "pc-disk-c.json"

    def measure(self, step) -> dict:
        import pc_disk_windows
        return pc_disk_windows.measure(KEEP_KB, self.usage()["used"], step)

    def usage(self) -> dict:
        u = shutil.disk_usage("/mnt/c")
        return {"total": u.total // 1024, "free": u.free // 1024, "used": (u.total - u.free) // 1024}


if __name__ == "__main__":
    t = time.monotonic()
    r = measure(roots(), lambda a, b: print(f"\r{a}/{b}", end="", file=sys.stderr))
    print(f"\n{time.monotonic() - t:.0f}s  {len(r['nodes'])} folders  {r['denied']} unreadable", file=sys.stderr)
    for f in hot(r["nodes"], r["roots"]):
        print(f"{r['nodes'][f] / 1024 / 1024:7.1f} GB  {'/'.join(kind_of(f)):18} {short(f)}")
