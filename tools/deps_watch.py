"""Known vulnerabilities in what a release ships but tools/deps.py cannot look up by package name alone.

- draw.io: not in OSV, so the advisories of its own repository are read and matched with the version ranges.
- Libraries inside a bundled library (Mermaid, draw.io, TOAST UI ...): `parts` lists the versions it can prove.
- Python of the Mac app and the Windows build, with OpenSSL, SQLite and the other libraries compiled into it.
- The other pinned files of a release: PyYAML, truststore, the WebView2 SDK, NSIS and Codex.

OSV answers an unknown package with "no results", which looks like "no vulnerabilities". Whatever has no usable source
here is therefore returned as unchecked and shown as such.

tools/deps_reviewed.json holds advisories that were read and do not apply. An entry names one version and ends on a date,
so an upgrade or the passing of time brings the advisory back.

`get(url, data=None) -> bytes` is passed in by tools/deps.py. Only names and versions of public software are sent.
"""
from __future__ import annotations

import datetime as dt
import json
import re
from pathlib import Path

CORE = Path(__file__).resolve().parent.parent
REVIEWED = CORE / "tools" / "deps_reviewed.json"
OSV = "https://api.osv.dev/v1/"
GITHUB = "https://api.github.com/repos/"
PBS = "https://raw.githubusercontent.com/astral-sh/python-build-standalone/"

# Compiled into the bundled Python: name in downloads.json -> Alpine package. Alpine is used only as a list of advisories.
PYTHON_PARTS = {"openssl-3.5": "openssl", "sqlite": "sqlite", "expat": "expat", "xz": "xz", "bzip2": "bzip2", "zlib": "zlib"}
PYTHON_UNCHECKED = ["libffi", "mpdecimal"]   # no advisory for any version, so an empty answer proves nothing
NODE_CORE = "https://raw.githubusercontent.com/nodejs/security-wg/main/vuln/core/index.json"
NODE_UNCHECKED = ["npm の中の部品"]
ALPINE = "Alpine:v3.23"
EXTERNAL = {("docx-preview", "jszip")}   # uses the copy next to it instead of carrying its own


def _num(version: str) -> tuple:
    return tuple(int(n) for n in re.findall(r"\d+", version)[:4]) + (0,) * (4 - min(4, len(re.findall(r"\d+", version))))


def _severity(vuln: dict) -> str:
    return str((vuln.get("database_specific") or {}).get("severity") or "").upper()


def osv(get, query: dict) -> list[dict]:
    """Advisories for an OSV query: [{id, aliases, summary, severity, fixed, fixed_all}]."""
    reply = json.loads(get(OSV + "query", json.dumps(query).encode()))
    if reply.get("next_page_token"):
        raise ValueError("OSV returned only a part of the advisories")
    name, eco, out = (query.get("package") or {}).get("name"), (query.get("package") or {}).get("ecosystem"), []
    for v in reply.get("vulns") or []:
        if v.get("withdrawn"):
            continue
        fixed = {e["fixed"] for a in v.get("affected") or [] if not name or (a.get("package") or {}).get("name") == name and (a["package"].get("ecosystem") == eco)
                 for r in a.get("ranges") or [] if r.get("type") != "GIT" for e in r.get("events") or [] if "fixed" in e}
        fixed = sorted(fixed, key=_num)
        out.append({"id": v["id"], "aliases": v.get("aliases") or [], "summary": (v.get("summary") or v.get("details") or "")[:160],
                    "severity": _severity(v), "fixed": fixed[-1] if fixed else None, "fixed_all": fixed})
    return out


def _in_range(version: str, text: str | None) -> bool | None:
    """Whether the version is inside "<= 32.6.8" or ">= 1.0, < 2.0". None when the text cannot be read."""
    tests = [re.fullmatch(r"(<=|>=|<|>|=)?\s*v?(\d+(?:\.\d+)*)", t.strip()) for t in (text or "").split(",")]
    if not all(tests):
        return None
    have, ok = _num(version), {"<=": (-1, 0), ">=": (1, 0), "<": (-1,), ">": (1,), "=": (0,)}
    # A bare version often means "found in this version", so older ones count as affected too.
    return all(((have > _num(t[2])) - (have < _num(t[2]))) in ok[t[1] or "<="] for t in tests)


def repo_advisories(get, repo: str, version: str) -> list[dict]:
    """Published advisories of a GitHub repository that cover the version. An unreadable range counts as affected."""
    rows, page = [], 1
    while True:
        part = json.loads(get(f"{GITHUB}{repo}/security-advisories?state=published&per_page=100&page={page}"))
        rows += part
        if len(part) < 100:
            break
        page += 1
    out = []
    for a in rows:
        if a.get("withdrawn_at"):
            continue
        fixes, hit = [], False
        for v in a.get("vulnerabilities") or [{}]:
            patched = re.findall(r"\d+(?:\.\d+)+", v.get("patched_versions") or "")
            inside = _in_range(version, v.get("vulnerable_version_range"))
            if inside is None:
                inside = not any(_num(p) <= _num(version) for p in patched)
            hit = hit or inside
            fixes += patched if inside else []
        if hit:
            fixes.sort(key=_num)
            out.append({"id": a["ghsa_id"], "aliases": [a["cve_id"]] if a.get("cve_id") else [], "summary": (a.get("summary") or "")[:160],
                        "severity": str(a.get("severity") or "").upper(), "fixed": fixes[-1] if fixes else None, "fixed_all": fixes})
    return out


def parts(name: str, entry: dict, version_meta: dict, vendor: Path) -> tuple[list[tuple[str, str]], list[str]]:
    """Libraries inside a bundled library: ([(name, version)], [names whose version is not known])."""
    listed = vendor / entry.get("bundled", f"{name}.DEPENDENCIES.LICENSE.txt")
    if listed.is_file():
        text = listed.read_text(encoding="utf-8")
        if f"{name} {entry['version']} の部品" not in text:
            return [], [f"{name} {entry['version']}"]   # written for another version
        known, unknown = [], []
        for dep, guess, version in re.findall(r"^## (\S+) (（ライセンス文の取得版 )?(\d+\.\d+\.\d+[^（）\s]*)", text, re.M):
            if guess:
                unknown.append(dep)
            else:
                known.append((dep, version))
        return known, unknown
    if entry.get("source"):
        return [], [f"{name} {entry['version']}"]
    known, unknown = [], []
    for dep, wanted in (version_meta.get("dependencies") or {}).items():
        if dep.startswith("@types/") or (name, dep) in EXTERNAL:
            continue
        if re.fullmatch(r"\d+\.\d+\.\d+[-+.0-9A-Za-z]*", wanted):
            known.append((dep, wanted))
            continue
        # A range does not say what was built in. DOMPurify leaves its version in the file.
        found = set()
        if dep == "dompurify":
            for file in {**entry.get("files", {}), **entry.get("urls", {})}:
                if file.endswith(".js"):
                    text = (vendor / file).read_text(encoding="utf-8", errors="replace")
                    found |= set(re.findall(r"@license DOMPurify (\d+\.\d+\.\d+)", text))
        if found:
            known += [(dep, v) for v in sorted(found)]
        else:
            unknown.append(dep)
    return known, unknown


def part_vulns(get, known: list[tuple[str, str]], ecosystem: str = "npm", suffix: str = "") -> list[dict]:
    if not known:
        return []
    queries = [{"package": {"name": n, "ecosystem": ecosystem}, "version": v + suffix} for n, v in known]
    results = json.loads(get(OSV + "querybatch", json.dumps({"queries": queries}).encode()))["results"]
    if len(results) != len(queries):
        raise ValueError("OSV returned an incomplete answer")
    return [{**row, "part": n, "part_version": v} for (n, v), query, r in zip(known, queries, results) if r.get("vulns") for row in osv(get, query)]


def python_vulns(get, version: str) -> list[dict]:
    """CPython advisories for a release.

    By commit, OSV misses advisories whose fix has not reached this branch. By version, it also returns those already fixed
    in the branch. So both are asked, and one found only by version is dropped when the record lists releases of this
    branch without this one.
    """
    tag, branch = f"v{version}", re.compile(rf"v{re.escape(version.rsplit('.', 1)[0])}\.\d+")
    ref = json.loads(get(f"{GITHUB}python/cpython/git/ref/tags/{tag}"))["object"]
    if ref["type"] == "tag":
        ref = json.loads(get(f"{GITHUB}python/cpython/git/tags/{ref['sha']}"))["object"]
    found = {}
    for row in osv(get, {"commit": ref["sha"]}):
        found.setdefault(next((i for i in [row["id"], *row["aliases"]] if i.startswith("CVE-")), row["id"]), row)
    for row in osv(get, {"package": {"name": "python", "ecosystem": "Bitnami"}, "version": version}):
        cve = next((a for a in row["aliases"] if a.startswith("CVE-")), None)
        if cve in found:
            found[cve]["severity"] = found[cve]["severity"] or row["severity"]
            continue
        try:
            record = json.loads(get(f"{OSV}vulns/{cve}")) if cve else {}
        except Exception:
            record = {}   # no detailed record: keep it, better one too many
        releases = {v for a in record.get("affected") or [] for v in a.get("versions") or [] if branch.fullmatch(v)}
        if not releases or tag in releases:
            found[cve or row["id"]] = {**row, "id": cve or row["id"], "fixed": None, "fixed_all": []}   # the fix named there is for a newer branch
    return list(found.values())


def node_vulns(get, version: str) -> list[dict]:
    """Advisories of the Node.js project for this version. A line that is no longer patched counts as affected."""
    have, major, out = _num(version), version.split(".")[0], []
    for row in json.loads(get(NODE_CORE)).values():
        patched = [p for p in re.findall(r"\d+\.\d+\.\d+", row.get("patched") or "") if p.split(".")[0] == major]
        named = re.search(rf"(?<![\d.]){major}(?:\.|\b)", row.get("vulnerable") or "")
        if not (any(have < _num(p) for p in patched) if patched else named):
            continue
        fixed = max(patched, key=_num) if patched else None
        for cve in row.get("cve") or [row.get("ref") or "Node.js"]:
            out.append({"id": cve, "aliases": [], "summary": str(row.get("description") or row.get("overview") or "")[:160],
                        "severity": str(row.get("severity") or "").upper(), "fixed": fixed, "fixed_all": patched})
    return out


def python_parts(get, release: str) -> list[tuple[str, str]]:
    """Versions of the libraries compiled into a python-build-standalone release."""
    data = json.loads(get(f"{PBS}{release}/pythonbuild/downloads.json"))
    out = []
    for key, name in PYTHON_PARTS.items():
        version = str(data[key]["version"])
        if name == "sqlite" and re.fullmatch(r"\d{7}", version):   # 3540100 is 3.54.1
            version = f"{version[0]}.{int(version[1:3])}.{int(version[3:5])}"
        out.append((name, version))
    return out


def shipped() -> list[dict]:
    """The pinned parts of a release, read from the files that build it."""
    import codex_setup
    import mac_app
    import node_runtime
    import windows_app
    nsis = re.search(r"nsis\.install --version=(\S+)", (CORE / ".github/workflows/windows-installer.yml").read_text(encoding="utf-8"))
    items = [{"name": "Python", "kind": "python", "label": f"Python（{'・'.join(where)} の配布版）", "version": version, "release": release,
              "how": "tools/mac_app.py と tools/windows_app.py の PY_RELEASE・PY_VERSION をそろえて上げ、両方の配布版を試す"}
             for (version, release), where in _python_builds(mac_app, windows_app).items()]
    items += [
        {"name": "Node.js", "kind": "node", "label": "Node.js（Mac・Windows の配布版）", "version": node_runtime.VERSION, "npm": node_runtime.NPM_VERSION,
         "how": "tools/node_runtime.py の版・npm の版・ハッシュをそろえて上げ、両方の配布版を試す"},
        {"name": "PyYAML", "kind": "python", "label": "PyYAML（配布版）", "version": mac_app.pinned("pyyaml")[0], "ecosystem": "PyPI",
         "how": "tools/requirements-pyyaml.txt と tools/windows_app.py の版とハッシュを差し替える"},
        {"name": "truststore", "kind": "python", "label": "truststore（Windows 版）", "version": windows_app.TRUSTSTORE_WHEEL.split("-")[1], "ecosystem": "PyPI",
         "how": "tools/windows_app.py の版とハッシュを差し替える"},
        {"name": "Microsoft.Web.WebView2", "kind": "windows", "label": "WebView2 SDK（Windows 版）", "version": windows_app.WEBVIEW_VERSION, "ecosystem": "NuGet",
         "how": "tools/windows_app.py の版とハッシュを差し替える"},
        {"name": "@openai/codex", "kind": "codex", "label": "Codex CLI（DayShirube が入れる版）", "version": codex_setup.PINNED, "ecosystem": "npm",
         "how": "tools/codex_setup.py の PINNED を確かめてから上げる（docs/agents.md）"},
        {"name": "NSIS", "kind": "windows", "label": "NSIS（Windows のインストーラー）", "version": nsis[1] if nsis else "?",
         "how": "https://nsis.sourceforge.io/ の告知を見て、.github/workflows/windows-installer.yml の版を上げる"},
    ]
    return items


def _python_builds(mac, windows) -> dict:
    out: dict = {}
    for where, module in (("Mac", mac), ("Windows", windows)):
        out.setdefault((module.PY_VERSION, module.PY_RELEASE), []).append(where)
    return out


def check_shipped(get, item: dict) -> None:
    """Fill vulns and unchecked of an item of shipped()."""
    if item["name"] == "Python":
        item["vulns"] = python_vulns(get, item["version"]) + part_vulns(get, python_parts(get, item["release"]), ALPINE, "-r0")
        for v in item["vulns"]:
            v["id"] = v["id"].removeprefix("ALPINE-")
            fixed = re.sub(r"-r\d+$", "", v["fixed"] or "")   # Alpine adds its own build number
            v["fixed"] = fixed if fixed != v.get("part_version") else None   # a patch by Alpine, not a new version
        item["unchecked"] = list(PYTHON_UNCHECKED)
    elif item["name"] == "Node.js":
        item["vulns"] = node_vulns(get, item["version"]) + part_vulns(get, [("npm", item["npm"])])
        item["unchecked"] = list(NODE_UNCHECKED)
    elif item.get("ecosystem"):
        item["vulns"] = osv(get, {"package": {"name": item["name"], "ecosystem": item["ecosystem"]}, "version": item["version"]})
    else:
        item["vulns"] = None   # no source


def reviewed(today: dt.date | None = None) -> list[dict]:
    """Entries of deps_reviewed.json that still hold."""
    today = today or dt.date.today()
    return [r for r in json.loads(REVIEWED.read_text(encoding="utf-8")) if dt.date.fromisoformat(r["until"]) >= today]


def split_reviewed(item: dict, rows: list[dict]) -> None:
    """Reclassify advisories from a fresh or saved scan.

    A row says that the advisory needs no action, or with "affected": true that it does reach DayShirube.
    An affected advisory stays open and is marked, so that the screen shows only those in red."""
    open_, done = [], []
    for v in [*(item.get("vulns") or []), *item.get("reviewed", [])]:
        v = {key: value for key, value in v.items() if key not in ("until", "affected", "reason", "auto")}
        name, version = v.get("part") or item["name"], v.get("part_version") or item["version"]
        hit = next((r for r in rows if r["id"] in (v["id"], *v.get("aliases", [])) and r["in"] == item["name"] and (r["package"], r["version"]) == (name, version)), None)
        if hit and hit.get("affected") is not True:
            done.append({**v, "until": hit["until"], "reason": hit.get("reason", ""), "auto": hit.get("by") == "auto"})
        else:
            open_.append({**v, "affected": True, "reason": hit.get("reason", "")} if hit else v)
    if item.get("vulns") is not None:
        rank = {"CRITICAL": 0, "HIGH": 1, "MODERATE": 2, "MEDIUM": 2, "": 3, "LOW": 4}
        item["vulns"] = sorted(open_, key=lambda v: rank.get(v["severity"], 3))
    item["reviewed"] = done
