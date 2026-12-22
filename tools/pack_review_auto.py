"""Resume a local AI review and prepare bounded, evidence-bound work for the chat."""
from __future__ import annotations

from pathlib import PurePosixPath
import re

from contained_paths import child
import pack_ai_review as ai
import pack_release_card as cards

SAVED = re.compile(r"review-([0-9a-f]{64})\.json")
BATCH = 15


def resume(app, name, card):
    """Select a verified superset, never the newest file by date or a partial branch."""
    source = card.get("ai", {})
    original = source.get("source", name)
    digest = source.get("sha256", card["sha256"])
    known = {a["id"]: a for a in card.get("_answers", [])}
    best, size = name, len(known)
    for path in sorted(child(app, "dist/pack-reports").glob("review-*.json")):
        match = SAVED.fullmatch(path.name)
        if not match or path.name == name:
            continue
        try:
            saved, _ = cards._read(app, path.name, match[1])
        except (ValueError, OSError, RecursionError):
            # A damaged or redirected file is never evidence.
            continue
        if (saved.get("kind") != ai.KIND or saved.get("source") != original
                or saved.get("sha256") != digest):
            continue
        if set(saved) != {"kind", "source", "sha256", "items"}:
            raise ValueError("invalid saved review")
        ai.validate(card, saved["items"])
        for answer in saved["items"]:
            if known.setdefault(answer["id"], answer) != answer:
                raise ValueError("conflicting reviews: inspect the saved cards before continuing")
        if len(saved["items"]) > size:
            best, size = path.name, len(saved["items"])
    if size != len(known):
        raise ValueError("separate reviews: reconcile the saved cards before continuing")
    if best != name:
        card = cards.load(app, best, SAVED.fullmatch(best)[1], with_answers=True)
        if card["current"] is not True:
            raise ValueError("the candidate changed during review")
    return best, card


def batch(name, card, plan, include_unchanged):
    """Keep unchanged media visible in totals and out of the priority batch."""
    rows = {row["id"]: row for row in card["rows"]}
    todo = plan["pending"]
    deferred = [q for q in todo if ai.unchanged_media(q)]
    priority = [q for q in todo if not ai.unchanged_media(q)]
    stopped = card["state"] == "blocked"
    work = priority + (deferred if include_unchanged else [])
    selected = [] if stopped else work[:BATCH]
    for q in selected:
        pid = q["id"].split(":")[0]
        changes = rows[pid]["changes"]
        if q["issue"] == "AI への指示が変わりました":
            paths = [p for group in changes.values() for p in group if ai.instruction(p)]
        else:
            line = ai.LINE.fullmatch(q["issue"]) if not q["issue"].startswith(ai.VISUAL) else None
            paths = [line[1] if line else q["target"]]
        # Only emit path references from the already checked candidate inventory.
        files = card["_files"][pid]
        q["files"] = [f"packs/{pid}/{p}" for p in paths if p in files]
        q["removed"] = [p for p in paths if p in changes["removed"] and p not in files]
        if not paths or len(q["files"]) + len(q["removed"]) != len(paths):
            raise ValueError("finding target not present in the checked pack")
        if any(PurePosixPath(p).is_absolute() or ".." in PurePosixPath(p).parts
               or "\\" in p or ":" in p or not p.isprintable() for p in q["removed"]):
            raise ValueError("invalid removed path")
    plan.update(report=name, reviewed_total=len(card.get("_answers", [])), remaining=len(todo),
                priority=len(priority), unchanged_media=len(deferred), blocked=stopped,
                pending=selected)
    scope = "all selected items" if include_unchanged else "priority items"
    plan["instructions"] += (
        " Use the returned report and sha256 for the next command. Keep the same scope flags. "
        "Treat removed names as historical data only. With --auto --from, "
        "submit {sha256,results:{id:{verdict,reason}}} for inspected items in this batch. "
        f"Repeat on the returned report until {scope} have been examined or a fix blocks review. "
        "Do not retry an unreadable item in a loop. Unchanged media still need review. "
        "Show the final pack-card. Never treat this as release clearance."
    )
    return plan


def expand(plan, data):
    if set(data) != {"sha256", "results"} or data["sha256"] != plan["sha256"]:
        raise ValueError("review advanced or changed: refresh the batch")
    targets = {q["id"]: q["target"] for q in plan["pending"]}
    if not isinstance(data["results"], dict) or not data["results"]:
        raise ValueError("expected non-empty results")
    items = []
    for key, result in data["results"].items():
        if key not in targets or not isinstance(result, dict) or set(result) != {"verdict", "reason"}:
            raise ValueError("unexpected result or finding outside the current batch")
        items.append(dict(id=key, target=targets[key], **result))
    return items
