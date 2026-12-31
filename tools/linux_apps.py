"""The apps of a desktop Linux, read from the .desktop files that its application menu uses.

An app is known by its desktop file ID (org.gnome.Calculator.desktop). Only an app found here is started, with the command in
its own file and without a shell. Versions come from dpkg, rpm, Flatpak and Snap; an app from elsewhere is listed without one.
"""
from __future__ import annotations

import datetime as dt
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess

ID = re.compile(r"[\w.\-]+\.desktop")
ICON_SIZES = ("128x128", "96x96", "64x64", "256x256", "48x48", "scalable", "512x512", "32x32")


def _data_dirs() -> list[Path]:
    """In order of precedence: a file in the home folder replaces the system one with the same ID."""
    home = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share")
    shared = [Path(p) for p in (os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":") if p]
    # A user service does not get these from the login session
    more = [home / "flatpak" / "exports" / "share", Path("/var/lib/flatpak/exports/share"), Path("/var/lib/snapd/desktop")]
    return list(dict.fromkeys([home, *shared, *more]))


def read_entry(path: Path) -> dict[str, str]:
    """The [Desktop Entry] group of a .desktop file."""
    entry, inside = {}, False
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = line.strip()
        if line.startswith("["):
            inside = line == "[Desktop Entry]"
        elif inside and "=" in line and not line.startswith("#"):
            key, value = line.split("=", 1)
            entry.setdefault(key.strip(), value.strip())
    return entry


def local_name(entry: dict[str, str]) -> str:
    lang = next((v for k in ("LC_ALL", "LC_MESSAGES", "LANG") if (v := os.environ.get(k))), "").split(".")[0]
    return entry.get(f"Name[{lang}]") or entry.get(f"Name[{lang.split('_')[0]}]") or entry.get("Name") or ""


def command(value: str, name: str = "", path: str = "") -> list[str]:
    """Exec= as arguments. The codes for files and URLs are dropped, because no file is passed."""
    out = []
    value = re.sub(r"\\([$`])", r"\1", value.replace("\\\\", "\\"))   # shlex keeps the backslash of these two
    for word in shlex.split(value):
        if word == "%i" or re.fullmatch(r"%[fFuUdDnNvm]", word):
            continue
        out.append(re.sub(r"%(.)", lambda m: {"%": "%", "c": name, "k": path}.get(m[1], ""), word))
    return out


def apps() -> list[dict]:
    """[{name, alt, appid, argv, icon, file}] of the apps shown in the application menu, by name."""
    found: dict[str, dict | None] = {}
    for base in _data_dirs():
        folder = base / "applications"
        for file in sorted(folder.rglob("*.desktop")) if folder.is_dir() else []:
            appid = "-".join(file.relative_to(folder).parts)
            if appid in found or not ID.fullmatch(appid):
                continue
            found[appid] = None   # a hidden entry in the home folder also hides the system one
            try:
                entry = read_entry(file)
                name = local_name(entry)
                argv_ = command(entry.get("Exec", ""), name, str(file))
            except (OSError, ValueError):
                continue
            hidden = any(entry.get(k, "").lower() == "true" for k in ("NoDisplay", "Hidden", "Terminal"))
            needs = entry.get("TryExec")
            if entry.get("Type") == "Application" and name and argv_ and not hidden and (not needs or shutil.which(needs)):
                found[appid] = {"name": name, "alt": entry.get("Name", ""), "appid": appid, "argv": argv_,
                                "icon": entry.get("Icon", ""), "file": str(file)}
    return sorted((a for a in found.values() if a), key=lambda a: a["name"].lower())


def argv(appid: str) -> list[str]:
    app = next((a for a in apps() if a["appid"] == appid), None)
    if not app:
        raise ValueError(f"この PC にアプリが見つかりません: {appid}")
    return app["argv"]


def icon_file(appid: str) -> Path | None:
    """The PNG or SVG picture of an app."""
    name = next((a["icon"] for a in apps() if a["appid"] == appid), "")
    if not name:
        return None
    if name.startswith("/"):
        places = [Path(name)]
    else:
        places = [base / "icons" / "hicolor" / size / "apps" / f"{name}{ext}"
                  for size in ICON_SIZES for base in _data_dirs() for ext in (".png", ".svg")]
        places += [Path("/usr/share/pixmaps") / f"{name}{ext}" for ext in (".png", ".svg")]
    return next((p for p in places if p.suffix in (".png", ".svg") and p.is_file()), None)


def _run(*argv: str) -> str:
    try:   # exit code 1 also means that only some of the files belong to a package
        return subprocess.run(argv, capture_output=True, encoding="utf-8", errors="replace", timeout=30,
                              stdin=subprocess.DEVNULL, env={**os.environ, "LC_ALL": "C"}).stdout
    except (OSError, subprocess.TimeoutExpired):
        return ""


def versions(files: list[str]) -> dict[str, str]:
    """{.desktop file: version of the package it came with}"""
    flatpak, snap, rest = {}, {}, []
    for file in files:
        try:
            entry = read_entry(Path(file))
        except OSError:
            continue
        if entry.get("X-Flatpak"):
            flatpak[file] = entry["X-Flatpak"]
        elif entry.get("X-SnapInstanceName"):
            snap[file] = entry["X-SnapInstanceName"]
        else:
            rest.append(file)
    return {**_deb_versions(rest), **_rpm_versions(rest), **_flatpak_versions(flatpak), **_snap_versions(snap)}


def _flatpak_versions(app: dict[str, str]) -> dict[str, str]:
    """The same app can be installed for one person and for the whole PC, in different versions."""
    known = {}
    for line in _run("flatpak", "list", "--app", "--columns=application,installation,version").splitlines() if app else []:
        name, place, version = (line.split("\t") + ["", ""])[:3]
        known[name, place == "user"] = version.strip()
    home = str(Path.home()) + "/"
    return {f: v for f, name in app.items() if (v := known.get((name, f.startswith(home))))}


def _snap_versions(app: dict[str, str]) -> dict[str, str]:
    known = {row[0]: row[1] for line in _run("snap", "list").splitlines()[1:] if len(row := line.split()) > 1} if app else {}
    return {f: known[name] for f, name in app.items() if name in known}


def _rpm_versions(files: list[str]) -> dict[str, str]:
    if not files or not shutil.which("rpm"):
        return {}
    # Every file name of each package that owns one of them: rpm does not say which file a package was found for
    wanted, out = set(files), {}
    for line in _run("rpm", "-qf", "--qf", "[%{=VERSION}\t%{FILENAMES}\n]", "--", *files).splitlines():
        version, _, path = line.partition("\t")
        if path in wanted:
            out[path] = version
    return out


def _deb_versions(files: list[str]) -> dict[str, str]:
    owner = {}
    for line in _run("dpkg-query", "-S", "--", *files).splitlines() if files else []:
        package, _, path = line.partition(": ")
        owner[path] = package.split(",")[0]
    if not owner:
        return {}
    rows = _run("dpkg-query", "-W", "-f", "${binary:Package}\t${Package}\t${Version}\n", "--", *sorted(set(owner.values()))).splitlines()
    version = {}
    for full, short, value in (row.split("\t") for row in rows):
        # 2:1.4.0-3ubuntu1 → 1.4.0, the version that the app itself shows
        version[full] = version[short] = re.sub(r"^\d+:|-[^-]*$", "", value)
    return {path: version[package] for path, package in owner.items() if package in version}


def launcher_versions(items: list[dict]) -> dict:
    """{id: {version | error}} for the apps in the launcher."""
    file = {a["appid"]: a["file"] for a in apps()}
    wanted = {i["id"]: file.get(str(i.get("target") or "")) for i in items if i.get("kind") == "app" and i.get("version") is not False}
    known = versions([f for f in wanted.values() if f])
    return {iid: {"version": known[f]} if f in known else {"error": "not found"} for iid, f in wanted.items()}


def inventory() -> list[dict]:
    """The rows of the list of installed apps (installed_apps.py)."""
    rows = apps()
    known = versions([a["file"] for a in rows])
    return [{"key": "linux:" + a["appid"], "name": a["name"], "version": known.get(a["file"], ""), "publisher": "",
             "date": dt.date.fromtimestamp(Path(a["file"]).stat().st_mtime).isoformat(), "source": "linux"} for a in rows]
