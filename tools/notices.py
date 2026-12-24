"""Keep THIRD_PARTY_NOTICES.md, the one ledger of everything we redistribute, in step with what is in the repository.

  python3 tools/notices.py          list what is missing from the ledger or out of date (exit 1 when there is something)
  python3 tools/notices.py --sync   write the versions of app/vendor/VENDOR.json into its table

Checked: the version and license files of every library in app/vendor/, the bundled runtimes, the packages the slide
export downloads, and the third-party data and images inside packs. deps.py runs the sync after it updates a library.
A data file in a pack is recognized by a source comment in its first lines, so generated data must name its source there.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

CORE = Path(__file__).resolve().parent.parent
LEDGER = "THIRD_PARTY_NOTICES.md"
SOURCE_NOTE = re.compile(r"CC[ -]?BY|CC0|PDL ?1|public domain|National Land Numerical|Natural Earth|ODbL", re.I)
MEDIA = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bin", ".glb", ".woff", ".woff2", ".ttf", ".otf", ".mp3", ".wav", ".ogg",
         ".csv", ".geojson"}
VERSION = r"(?<![\w.]){}(?![\w.]*\w)"


def _manifest(core: Path) -> dict:
    return json.loads((core / "app/vendor/VENDOR.json").read_text(encoding="utf-8"))


def _license(spec: dict) -> str:
    """The first license file of a library: the key that ties it to its row in the ledger."""
    return next((f for f in [*(spec.get("files") or {}), *(spec.get("urls") or {})] if "LICENSE" in f), "")


def _row(lines: list[str], spec: dict) -> int | None:
    mark = f"`app/vendor/{_license(spec)}`"
    return next((i for i, line in enumerate(lines) if line.startswith("|") and mark in line), None)


def sync(old: dict[str, str], core: Path = CORE) -> list[str]:
    """Replace the versions in `old` ({library: version before}) with those of VENDOR.json. Returns the changed libraries."""
    path = core / LEDGER
    lines = path.read_text(encoding="utf-8").split("\n")
    changed = []
    for name, spec in _manifest(core).items():
        at = _row(lines, spec)
        if name not in old or at is None:
            continue
        cells = lines[at].split("|")
        cells[2] = re.sub(VERSION.format(re.escape(old[name])), spec["version"], cells[2], count=1)
        if (new := "|".join(cells)) != lines[at]:
            lines[at] = new
            changed.append(name)
    if changed:
        path.write_text("\n".join(lines), encoding="utf-8")
    return changed


def _sync_all(core: Path = CORE) -> list[str]:
    """For rows that hold a single version, whatever it was before."""
    lines = (core / LEDGER).read_text(encoding="utf-8").split("\n")
    old = {}
    for name, spec in _manifest(core).items():
        at = _row(lines, spec)
        found = re.findall(r"\d+(?:\.\d+)+", lines[at].split("|")[2]) if at is not None else []
        if len(found) == 1:
            old[name] = found[0]
    return sync(old, core)


def bundled_files(core: Path = CORE) -> list[str]:
    """Media and generated data that ship inside packs and app/assets, without the screenshots in docs/."""
    out = []
    for top in ("packs", "app/assets"):
        for f in sorted((core / top).rglob("*")):
            rel = f.relative_to(core)
            if not f.is_file() or {"docs", "node_modules"} & set(rel.parts) or any(p.startswith(".") for p in rel.parts):
                continue
            if f.suffix.lower() in MEDIA:
                out.append(rel.as_posix())
            elif f.suffix in (".js", ".json"):
                with f.open(encoding="utf-8", errors="replace") as src:
                    head = [src.readline(400) for _ in range(3)]
                if any(line.startswith("//") and SOURCE_NOTE.search(line) for line in head):
                    out.append(rel.as_posix())
    return out


def _named(rel: str, text: str) -> bool:
    """The ledger names the file, or a folder of it below the pack itself (`packs/x/assets/`)."""
    parts = rel.split("/")
    folders = ["/".join(parts[:n]) + "/" for n in range(3, len(parts))]
    return f"`{rel}`" in text or any(f"`{folder}`" in text for folder in folders)


def problems(core: Path = CORE) -> list[str]:
    text = (core / LEDGER).read_text(encoding="utf-8")
    lines = text.split("\n")
    out = []
    for name, spec in _manifest(core).items():
        at = _row(lines, spec)
        if at is None:
            out.append(f"{name}: no row with its license file")
        elif not re.search(VERSION.format(re.escape(spec["version"])), lines[at].split("|")[2]):
            out.append(f"{name}: the ledger does not say {spec['version']}")
    for f in sorted((core / "app/vendor").rglob("*")):
        rel = f.relative_to(core).as_posix()
        if f.is_file() and re.search(r"LICENSE|NOTICES", f.name) and rel not in text:
            out.append(f"{rel}: license file is not mentioned")
    runtimes = {"tools/node_runtime.py": ("VERSION", "NPM_VERSION"), "tools/windows_app.py": ("PY_VERSION", "WEBVIEW_VERSION")}
    for file, names in runtimes.items():
        source = (core / file).read_text(encoding="utf-8")
        for name in names:
            found = re.search(rf'^{name} = "([^"]+)"', source, re.M)
            if not found:
                out.append(f"{file}: {name} was not found")
            elif not re.search(VERSION.format(re.escape(found[1])), text):
                out.append(f"{file}: {name} {found[1]} is not in the ledger")
    export = json.loads((core / "packs/slide-deck/skills/slide-deck/export-deps/package.json").read_text(encoding="utf-8"))
    for name, version in export["dependencies"].items():
        if not any(line.startswith("|") and name.lower() in line.lower() and version in line for line in lines):
            out.append(f"slide export: {name} {version} is not in the ledger")
    out += [f"{rel}: bundled file without a source" for rel in bundled_files(core) if not _named(rel, text)]
    return out


if __name__ == "__main__":
    if "--sync" in sys.argv[1:]:
        print("\n".join(_sync_all()) or "nothing to sync")
    found = problems()
    print("\n".join(found) or "the ledger is complete")
    sys.exit(bool(found))
