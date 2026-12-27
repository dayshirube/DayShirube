"""Keep the disk tidy: what to leave out of the suggestions, when to tell the person, and what to look at before deleting.

  python3 tools/tasks.py disk                        the last measurement (see tools/pc_disk.py)
  python3 tools/tasks.py disk scan                   measure now
  python3 tools/tasks.py disk check <path>...        read-only look at what would be lost and how much space would come back
  python3 tools/tasks.py disk keep <path> [--note <why>]
  python3 tools/tasks.py disk unkeep <path>

From WSL, add --windows to see or measure the C drive (its folders are written as C:/...).

Nothing is deleted from here. The choices are kept in data/pc-disk.json so that they are backed up with the workspace.
"""
from __future__ import annotations

import ctypes
import datetime as dt
import fnmatch
import json
import os
from pathlib import Path
import stat
import struct
import subprocess
import sys
import threading

import pc_disk

GB = 1024 * 1024                    # sizes are in KB
EVERY = dt.timedelta(days=7)
LOW = 0.10                          # tell the person when less than this part of the disk is free
GREW_KB = 20 * GB
KEPT_GREW_KB, KEPT_GREW = 2 * GB, 0.2   # a kept place comes back to the suggestions after growing by both
PRECIOUS = (".env*", "*.pem", "*.p8", "*.p12", "*.key", "*.keystore", "*.mobileprovision", "*.sqlite*", "*.db", "*.dump")
RECORDS = ("*.log", "*.png", "*.jpg", "*.mp4", "*.mov", "*.webm", "*-report*", "*.dmg", "*.ipa", "*.xcarchive")
MADE = {"node_modules", ".venv", "venv", "site-packages", "__pycache__", "DerivedData", "Pods"}
_LOCK = threading.Lock()


class Choices:
    """data/pc-disk.json: {"auto": true, "keep": {"~/path": {"kb", "at", "note"}}}"""

    def __init__(self, workspace: Path):
        self.file = Path(workspace) / "data" / "pc-disk.json"

    def load(self) -> dict:
        try:
            d = json.loads(self.file.read_text(encoding="utf-8"))
        except FileNotFoundError:
            d = {}
        if not isinstance(d, dict) or not isinstance(d.get("keep", {}), dict):
            raise ValueError("data/pc-disk.json is not in the expected form")
        return {"auto": d.get("auto") is not False, "keep": d.get("keep", {})}

    def change(self, edit) -> None:
        with _LOCK:
            d = self.load()      # a broken file is reported, never replaced with an empty one
            edit(d)
            self.file.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.file.with_suffix(".tmp")
            tmp.write_text(json.dumps(d, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
            os.replace(tmp, self.file)

    def set_auto(self, on: bool) -> None:
        self.change(lambda d: d.update(auto=on))

    def keep(self, path: str, kb: int, note: str = "") -> None:
        name = pc_disk.short(path)
        self.change(lambda d: d["keep"].update({name: {"kb": kb, "at": dt.date.today().isoformat(), "note": note.strip()[:200]}}))

    def unkeep(self, path: str) -> None:
        self.change(lambda d: d["keep"].pop(pc_disk.short(path), None))


def kept(path: str, nodes: dict[str, int], keep: dict) -> dict | None:
    """What the page shows for a kept place. `grown` is set once it is worth another look.
    A folder holding little else than kept places counts as kept too, but is not one of the choices (`own`)."""
    kb, row = nodes[path], keep.get(pc_disk.short(path))
    if row:
        more = kb - row.get("kb", kb)
        return {"own": True, "note": row.get("note", ""), "grown": more if more >= max(KEPT_GREW_KB, row.get("kb", 0) * KEPT_GREW) else 0}
    inside = {k: pc_disk.full(k) for k in keep}
    inside = {k: p for k, p in inside.items() if p in nodes and p.startswith(path + os.sep)}
    outer = [k for k, p in inside.items() if not any(p.startswith(q + os.sep) for q in inside.values())]
    if not outer or any(kept(inside[k], nodes, keep)["grown"] for k in outer):
        return None
    rest = kb - sum(nodes[inside[k]] for k in outer)
    return {"own": False, "note": keep[outer[0]].get("note", ""), "grown": 0} if rest < max(KEPT_GREW_KB, kb * KEPT_GREW) else None


def remakeable(nodes: dict[str, int], keep: dict, protected=()) -> list[dict]:
    """Totals of what can be made or downloaded again. Many small folders never reach the list of the largest places."""
    found: dict[str, dict] = {}
    inside: list[str] = []
    # A cache may contain large local models or a pinned folder. Never suggest
    # the entire parent as disposable, but continue looking at its siblings.
    skip = [pc_disk.full(k) for k in keep] + list(protected)
    for p in sorted(nodes):          # a folder comes before what is in it
        if any(p == s or p.startswith(s + os.sep) or s.startswith(p + os.sep) for s in skip) or (inside and p.startswith(inside[-1] + os.sep)):
            continue
        kind, care = pc_disk.kind_of(p)
        if care == "redo":
            inside.append(p)
            row = found.setdefault(kind, {"kind": kind, "count": 0, "kb": 0})
            row["count"] += 1
            row["kb"] += nodes[p]
    return sorted(found.values(), key=lambda r: -r["kb"])


def due(measured_at: str, now: dt.datetime | None = None) -> bool:
    return (now or dt.datetime.now().astimezone()) - dt.datetime.fromisoformat(measured_at) >= EVERY


def alert(d: dict) -> dict | None:
    """Whether a weekly measurement is worth a notification."""
    disk, prev = d["disk"], d.get("prev") or {}
    grown = disk["used"] - prev["used"] if prev.get("used") else 0
    if disk["free"] < disk["total"] * LOW:
        return {"reason": "low", "free": disk["free"], "grown": grown}
    if grown >= GREW_KB:
        return {"reason": "grew", "free": disk["free"], "grown": grown}
    return None


class _AttrList(ctypes.Structure):
    _fields_ = [("count", ctypes.c_ushort), ("reserved", ctypes.c_ushort), ("common", ctypes.c_uint32), ("vol", ctypes.c_uint32),
                ("dir", ctypes.c_uint32), ("file", ctypes.c_uint32), ("fork", ctypes.c_uint32)]


def _own_bytes():
    """A function giving the bytes that only this file uses. APFS copies share blocks, so sizes from `du` promise too much."""
    if sys.platform != "darwin":
        return lambda path, st: getattr(st, "st_blocks", None) * 512 if hasattr(st, "st_blocks") else st.st_size
    lib = ctypes.CDLL(None, use_errno=True)
    want, buf = _AttrList(5, 0, 0, 0, 0, 0, 0x8), ctypes.create_string_buffer(64)   # ATTR_CMNEXT_PRIVATESIZE

    def own(path: str, st: os.stat_result) -> int:
        if lib.getattrlist(os.fsencode(path), ctypes.byref(want), buf, 64, ctypes.c_ulong(0x21)):   # NOFOLLOW | ATTR_CMN_EXTENDED
            return st.st_blocks * 512
        return struct.unpack_from("<q", buf, 4)[0]
    return own


def _git(repo: str, *args: str) -> str | None:
    try:
        r = subprocess.run(["git", "-c", "core.fsmonitor=false", "-C", repo, *args], capture_output=True, text=True, errors="replace",
                           stdin=subprocess.DEVNULL, timeout=60, env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"})
    except (OSError, subprocess.TimeoutExpired):
        return None
    return r.stdout if r.returncode == 0 else None


def _repo(path: str, linked: bool) -> dict:
    """Changes and commits that exist only in this copy. None means that Git could not answer: treat it as "do not know"."""
    status = _git(path, "status", "--porcelain")
    # A linked worktree leaves its branches in the main repository, a clone takes everything that was not pushed with it
    commits = _git(path, "rev-list", "--count", "HEAD", "--not", "--branches", "--tags", "--remotes") if linked else \
        _git(path, "rev-list", "--count", "HEAD", "--branches", "--tags", "--not", "--remotes")
    stash = "" if linked else _git(path, "stash", "list")
    return {"path": pc_disk.short(path), "worktree": linked, "uncommitted": None if status is None else len(status.splitlines()),
            "only_here": None if commits is None else int(commits), "stashes": None if stash is None else len(stash.splitlines())}


def check(path: str) -> dict:
    """Read-only facts to put in front of the person before anything is deleted."""
    top = os.path.abspath(os.path.expanduser(path))
    first = os.lstat(top)
    if stat.S_ISLNK(first.st_mode):
        return {"path": pc_disk.short(top), "link_to": os.readlink(top)}
    if pc_disk.offline(first):
        raise OSError("Cannot inspect a cloud placeholder or reparse point")
    own, links = _own_bytes(), {}
    size = back = unreadable = 0
    newest = 0.0
    repos, precious, records = [], [], {}

    def add(p: str, name: str, plain: bool) -> None:
        nonlocal size, back, newest, unreadable
        try:
            st = os.lstat(p)
        except OSError:
            unreadable += 1
            return
        if pc_disk.offline(st):
            unreadable += 1
            return
        if not stat.S_ISREG(st.st_mode):
            return
        newest = max(newest, st.st_mtime)
        if st.st_nlink > 1:          # space comes back only when the last name of a file goes
            seen = links[(st.st_dev, st.st_ino)] = links.get((st.st_dev, st.st_ino), 0) + 1
            if seen == 1:
                size += round(pc_disk._file_kb(st) * 1024)
            if seen == st.st_nlink:
                back += own(p, st)
        else:
            size += round(pc_disk._file_kb(st) * 1024)
            back += own(p, st)
        if plain:
            if any(fnmatch.fnmatch(name.lower(), x) for x in PRECIOUS) and not name.endswith((".example", ".sample")):
                precious.append(pc_disk.short(p))
            for x in RECORDS:
                if fnmatch.fnmatch(name.lower(), x):
                    records[x] = records.get(x, 0) + 1
                    break

    def missed(_: OSError) -> None:
        nonlocal unreadable
        unreadable += 1

    if stat.S_ISREG(first.st_mode):
        add(top, os.path.basename(top), True)
    for folder, dirs, files in os.walk(top, onerror=missed):
        if os.name == "nt":
            for name in dirs[:]:
                try:
                    if not pc_disk.offline(os.lstat(os.path.join(folder, name))):
                        continue
                except OSError:
                    pass
                dirs.remove(name)
                unreadable += 1
        parts = Path(folder).relative_to(top).parts
        plain = not any(x in MADE or x == ".git" or x.endswith(".app") for x in parts)
        if plain and (".git" in dirs or ".git" in files):
            repos.append(_repo(folder, ".git" in files))
        for name in files:
            add(os.path.join(folder, name), name, plain)
    return {"path": pc_disk.short(top), "gb": round(size / 1024 ** 3, 2), "back_gb": round(back / 1024 ** 3, 2),
            "newest": dt.datetime.fromtimestamp(newest).isoformat(timespec="minutes") if newest else None,
            "git": repos, "precious": precious[:20], "precious_count": len(precious), "records": records, "unreadable": unreadable}


def report(disk: "pc_disk.Disk") -> str:
    v = disk.view()
    gb = lambda kb: f"{kb / GB:.1f} GB"
    if not v.get("at"):
        return f"Not measured yet. Free: {gb(v['disk']['free'])}. Run: tasks.py disk scan"
    out = [f"Measured {v['at']}  free {gb(v['disk']['free'])} of {gb(v['disk']['total'])}"
           + (f"  used {(v['disk']['used'] - v['prev']['used']) / GB:+.1f} GB since {v['prev']['at']}" if v["prev"] else "")]
    for r in v["hot"]:
        k = r["keep"]
        mark = "" if not k else f"  KEEP{' (' + k['note'] + ')' if k['note'] else ''}" + (f" but grew by {gb(k['grown'])}" if k["grown"] else "")
        out.append(f"{gb(r['kb']):>9}  {(r['kind'] or '-') + '/' + (r['care'] or '-'):18} {r['short']}{mark}")
    out += [f"Can be made again: {r['kind']} x{r['count']}, {gb(r['kb'])}" for r in v["remake"]]
    listed = {r["short"] for r in v["hot"]}
    out += [f"Kept: {p}  {k.get('note', '')}".rstrip() for p, k in disk.choices.load()["keep"].items() if p not in listed]
    return "\n".join(out)


def cli(workspace: Path, gen: Path, argv: list[str]) -> int:
    windows = "--windows" in argv
    argv = [a for a in argv if a != "--windows"]
    if windows and not pc_disk.wsl_env.is_wsl():
        print("--windows is for WSL", file=sys.stderr)
        return 2
    disk = (pc_disk.WindowsDisk if windows else pc_disk.Disk)(gen, workspace)
    cmd, rest = (argv[0] if argv else ""), argv[1:]
    note = ""
    if cmd == "keep" and "--note" in rest:
        i = rest.index("--note")
        note, rest = " ".join(rest[i + 1:i + 2]), rest[:i] + rest[i + 2:]
    if not cmd or cmd == "scan":
        if cmd:
            disk.scan()
            if disk.error:
                print(f"Could not measure: {disk.error}", file=sys.stderr)
                return 1
        print(report(disk))
    elif cmd == "check" and rest:
        for p in rest:
            try:
                print(json.dumps(check(pc_disk.full(p)), ensure_ascii=False, indent=1))
            except OSError as ex:
                print(f"{p}: {ex}", file=sys.stderr)
                return 1
    elif cmd in ("keep", "unkeep") and len(rest) == 1:
        path = os.path.abspath(pc_disk.full(rest[0]))
        if cmd == "unkeep":
            disk.choices.unkeep(path)
        else:
            kb = (pc_disk.WindowsDisk(gen, workspace) if path.startswith("/mnt/c/") and pc_disk.wsl_env.is_wsl() else disk).size_of(path)
            if kb is None:
                if not os.path.exists(path):
                    print(f"Not found: {path}", file=sys.stderr)
                    return 1
                kb = round(check(path).get("gb", 0) * GB)
            disk.choices.keep(path, kb, note)
        print(f"{cmd}: {pc_disk.short(path)}")
    else:
        print(__doc__, file=sys.stderr)
        return 2
    return 0
