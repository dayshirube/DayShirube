"""Read-only decision support for a saved check-packs report. No release operations."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re
import subprocess

import yaml

from contained_paths import child
import pack_release_check as check
import pack_ai_review as ai

NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,119}\.json")
DIGEST = re.compile(r"[0-9a-f]{64}")
GROUPS = ("added", "changed", "removed", "unknown", "unchanged")
TRIALS = {"substitution", "expiry", "concurrent", "unknown"}
LIMIT = 2_000_000


def _strings(items):
    if not isinstance(items, list) or not all(isinstance(s, str) and s.strip() for s in items):
        raise ValueError("invalid report list")
    return items


def _summary(r):
    if (not isinstance(r, dict) or r.get("channel") != "bundled" or r.get("publishable") is not False
            or r.get("status") not in ("compared", "review", "blocked") or not isinstance(r.get("packs"), dict)):
        raise ValueError("expected a bundled comparison")
    packs = r["packs"]
    groups = {key: _strings(r.get(key)) for key in GROUPS}
    ids = [pid for group in groups.values() for pid in group]
    if (len(ids) != len(packs) or set(ids) != set(packs) or not all(check.packs.ID_RE.fullmatch(p) for p in ids)
            or r.get("count") != len(packs) - len(groups["removed"])):
        raise ValueError("invalid pack inventory")
    errors = _strings(r.get("errors"))
    blocked = set(_strings(r.get("blocked")))
    if not blocked.issubset(packs):
        raise ValueError("invalid blockers")
    rows = []
    for group, members in groups.items():
        for pid in members:
            p = packs[pid]
            if not isinstance(p, dict) or p.get("pack") != pid or p.get("status") not in ("review", "compared", "blocked"):
                raise ValueError("invalid pack record")
            issues = _strings(p.get("errors"))
            review = _strings(p.get("review"))
            if (issues or p["status"] == "blocked" or p.get("runtime_tests") == "failed"
                    or p.get("built_match") is False or group in ("unknown", "removed")):
                blocked.add(pid)
            if group == "unchanged" and pid not in blocked:
                continue
            changes = p.get("changes", {})
            if not isinstance(changes, dict):
                raise ValueError("invalid changes")
            rows.append(dict(id=pid, group=group, old=p.get("previous_version"), version=p.get("version"),
                             has_diff=all(k in changes for k in ("added", "modified", "removed")),
                             impact=p.get("impact"), suggested=p.get("suggested_version"),
                             changes={k: _strings(changes.get(k, [])) for k in ("added", "modified", "removed")},
                             errors=issues, review=review, blocked=pid in blocked))
    delivery = r.get("delivery_trial", {})
    book = packs.get("bookkeeping", {})
    rehearsal = book.get("rehearsal", {})
    if not isinstance(delivery, dict) or not isinstance(rehearsal, dict):
        raise ValueError("invalid trial")
    trial = _strings(delivery.get("passed", []))
    books = _strings(rehearsal.get("passed", []))
    built = r.get("built_match")
    failed = bool(errors or blocked or r["status"] == "blocked" or built is False
                  or delivery.get("failed") or rehearsal.get("failed"))
    missing = (not ids or not r.get("previous_app_version") or built is not True or not r.get("built_app_version")
               or any(p.get("built_match") is not True for p in packs.values())
               or set(trial) != TRIALS or delivery.get("failed") != []
               or (book and (book.get("runtime_tests") != "passed" or not books)))
    reviews = sum(bool(row["review"]) for row in rows)
    findings = [issue for row in rows for issue in row["review"]]
    visual = sum(issue.startswith("内容の目視確認が必要です ") for issue in findings)
    host = sum(issue.startswith("本体で動く server.py ") for issue in findings)
    state = "blocked" if failed else "incomplete" if missing else "review" if reviews or r["status"] == "review" else "compared"
    rows.sort(key=lambda row: (not row["blocked"], not row["review"], row["id"]))
    return dict(state=state, previous=r.get("previous_app_version"), built=built, candidate=r.get("built_app_version"),
                counts={k: len(v) for k, v in groups.items()}, reviews=reviews, blocked=len(blocked), errors=errors,
                rows=rows, delivery=len(set(trial) & TRIALS), books=books, book_status=book.get("runtime_tests"),
                visual=visual, host=host, other=len(findings) - visual - host)


def _current(app, report, card, with_files=False):
    """Check for drift without executing pack code or running a fresh rehearsal."""
    try:
        files = check.inventory.sources(app)
        expected = set(report["packs"]) - set(report["removed"])
        if set(files) != expected or (card["candidate"] and child(app, "VERSION").read_text().strip() != card["candidate"]):
            return False
        names = {}
        for pid, paths in files.items():
            snap = check._snapshot(child(app, "packs/" + pid), paths)
            if snap["sha256"] != report["packs"][pid].get("sha256"):
                return False
            label = snap["manifest"].get("name")
            if isinstance(label, str):
                names[pid] = label
        for row in card["rows"]:
            row["name"] = names.get(row["id"], row["id"])
        if with_files:
            card["_files"] = {pid: set(paths) for pid, paths in files.items()}
        return True
    except (OSError, ValueError, TypeError, RecursionError, subprocess.CalledProcessError, yaml.YAMLError):
        return None


def parse(raw):
    def unique(pairs):
        obj = dict(pairs)
        if len(obj) != len(pairs):
            raise ValueError("duplicate key")
        return obj
    if len(raw) > LIMIT:
        raise ValueError("report too large")
    data = json.loads(raw, object_pairs_hook=unique)
    if not isinstance(data, dict):
        raise ValueError("expected a JSON object")
    return data


def _read(app, name, digest):
    if not isinstance(name, str) or not NAME.fullmatch(name):
        raise ValueError("invalid report name")
    path = child(app, "dist/pack-reports/" + name)
    if not path.is_file():
        raise ValueError("missing report")
    with path.open("rb") as f:
        raw = f.read(LIMIT + 1)
    sha = hashlib.sha256(raw).hexdigest()
    if digest is not None and (not isinstance(digest, str) or not DIGEST.fullmatch(digest) or sha != digest):
        raise ValueError("report mismatch")
    return parse(raw), sha


def load(app: Path, name: str, digest: str | None = None, *, with_answers=False):
    report, sha = _read(app, name, digest)
    review = None
    if report.get("kind") == ai.KIND:
        review = report
        if (set(review) != {"kind", "source", "sha256", "items"} or not review["sha256"]
                or name != f"review-{sha}.json"):
            raise ValueError("invalid AI review reference")
        report, _ = _read(app, review["source"], review["sha256"])
    card = _summary(report)
    card.update(sha256=sha, current=_current(app, report, card, with_answers), gate=card["state"])
    if review:
        if card["gate"] != "review":
            raise ValueError("review requires a complete comparison")
        ai.validate(card, review["items"])
        ai.attach(card, review)
        if with_answers:
            card["_answers"] = review["items"]
    return card


def cli(app, args):
    if len(args) != 1:
        print("Usage: release.py pack-card <report filename in dist/pack-reports>")
        return 2
    try:
        card = load(app, args[0])
    except (ValueError, OSError, RecursionError):
        print("Cannot verify the saved pack report.")
        return 1
    print("```packrelease")
    print(json.dumps({"report": args[0], "sha256": card["sha256"]}, separators=(",", ":")))
    print("```")
    return 0
