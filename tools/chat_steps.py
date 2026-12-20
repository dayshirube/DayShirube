"""Translate a provider's per-turn checklist without exposing tool inputs or reasoning."""

# Claude Code offers its checklist tool only when it is named in --allowedTools. Without this setting it
# offers TaskCreate/TaskUpdate, which report one change at a time; TodoWrite sends the whole list.
CLAUDE_ARGS = ("--allowedTools", "TodoWrite")
CLAUDE_ENV = {"CLAUDE_CODE_ENABLE_TASKS": "0"}


def snapshot(rows, *, legacy=False):
    if not isinstance(rows, list) or len(rows) > 100:
        return None
    steps = []
    for row in rows:
        if not isinstance(row, dict):
            return None
        label = row.get("step") or row.get("content") or row.get("text")
        if not isinstance(label, str) or not label.strip():
            return None
        if legacy:
            state = "completed" if row.get("completed") is True else "pending"
        else:
            state = row.get("status")
            if state == "inProgress":
                state = "in_progress"
            if state not in ("completed", "in_progress", "pending"):
                return None
        steps.append({"label": " ".join(label.split())[:300], "state": state})
    if legacy:
        current = next((s for s in steps if s["state"] == "pending"), None)
        if current:
            current["state"] = "in_progress"
    # One step is current at a time: later "in_progress" rows are shown as still to do.
    active = [s for s in steps if s["state"] == "in_progress"]
    for extra in active[1:]:
        extra["state"] = "pending"
    return {"k": "steps", "steps": steps}


def claude(block):
    if block.get("name") == "TodoWrite" and isinstance(block.get("input"), dict):
        return snapshot(block["input"].get("todos"))
