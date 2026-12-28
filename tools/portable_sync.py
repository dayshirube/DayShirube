"""Skills, instructions and day plans between the person's own PCs. They see every change and approve all of them in one press."""
from __future__ import annotations

from datetime import date
import difflib
import hashlib
import json
from pathlib import Path
import re
import secrets
import sys
import tempfile

import yaml
import task_sync
from task_sync import PROJECT, Refused
from task_sync_gate import Offline, Stopped, looks_secret

KIND = "portable"
SKILL = re.compile(r"(skills(?:-user)?)/([a-zA-Z0-9][a-zA-Z0-9_-]{0,63})")
RULES = ("CLAUDE.md", "data/harness.yaml")
LITTER = {".DS_Store", "Thumbs.db", "desktop.ini", "__pycache__"}      # left behind by the system, not part of a skill
GENERATED = re.compile(r"<!-- dayshirube:harness:begin.*?<!-- dayshirube:harness:end -->", re.S)
SENSITIVE = re.compile(r"(?im)(?:(?:^|[,{])\s*(?:export\s+)?[\"']?[\w-]*(?:password|passwd|token|api[_-]?key|secret|private[_-]?key)[\"']?\s*[:=]\s*\S|-----BEGIN [^\n]*PRIVATE KEY|\[REDACTED\]|://[^/\s]+:[^/\s]+@)")


def require(ok, reason="unreadable"):
    if not ok:
        raise Refused(reason)


def safe(ws, name):
    path = ws
    for part in name.split("/"):
        require(not re.match(r"\.[^.]", part), "hidden_file")
        require(part not in ("", ".", "..") and not part.startswith(".") and
                not re.search(r"[\\:\x00-\x1f]", part) and not part.lower().endswith((".pem", ".key", ".p12", ".tfvars", ".env")))
        require(not re.match(r"(?i)^(?:id_(?:rsa|dsa|ecdsa|ed25519)|credentials|secrets?|passwords?|tokens?)(?:[._-]|$)", part), "secret")
        path /= part
        require(not path.is_symlink())
    return path


def clean(text):
    require(isinstance(text, str) and "\x00" not in text)
    require(not SENSITIVE.search(text) and not looks_secret(text), "secret")
    return text


def day(key):
    require(re.fullmatch(r"data/daily/\d{4}-\d\d-\d\d\.md", key))
    try:
        return date.fromisoformat(Path(key).stem)
    except ValueError:
        raise Refused("unreadable") from None


def valid(key):
    if key not in RULES and not SKILL.fullmatch(key):
        day(key)
    return key


def files(path):
    found = {}
    for child in path.rglob("*"):
        name = child.relative_to(path).as_posix()
        if LITTER.intersection(name.split("/")):
            continue
        if child.is_dir() and not child.is_symlink():      # an empty folder is nothing to carry; the path of a file in it is checked below
            continue
        safe(path, name)
        require(child.is_file() and child.stat().st_size <= 300000 and len(found) < 50, "too_large")
        found[name] = clean(child.read_text(encoding="utf-8"))
    require("SKILL.md" in found)
    return found


def instructions(text):
    require(text.count("<!-- dayshirube:harness:begin") == text.count("<!-- dayshirube:harness:end") ==
            len(GENERATED.findall(text)) <= 1)
    return GENERATED.sub("", text).strip()


def plan(text):
    # Only the two named sections travel. Notes, meeting detail elsewhere and reviews stay here.
    import tasks
    parsed = tasks.parse_daily_text(text)
    return {"goals": parsed["goals"], "blocks": parsed["blocks"]}


def local(ws, key):
    path = safe(ws, valid(key))
    if not path.exists():
        return None
    if SKILL.fullmatch(key):
        return files(path)
    require(path.is_file() and path.stat().st_size < 2_000_000, "too_large")
    text = path.read_text(encoding="utf-8")
    if key == RULES[0]:
        return {"instructions": instructions(text)}
    if key == RULES[1]:
        try:
            own = yaml.safe_load(text) or {}
        except yaml.YAMLError:
            raise Refused("unreadable") from None
        require(isinstance(own, dict))
        rules = own.get("never", [])
        require(isinstance(rules, list) and all(isinstance(r, str) for r in rules))
        return {"never": rules}
    return plan(text)


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True)


def stamp(obj):
    return hashlib.sha256(dump(obj).encode()).hexdigest()


def validate(key, obj):
    require(isinstance(obj, dict))
    require(len(dump(obj).encode("utf-16-le")) < 62000, "too_large")
    if SKILL.fullmatch(key):
        require(0 < len(obj) <= 50 and "SKILL.md" in obj and obj["SKILL.md"])
        seen = set()
        for name, text in obj.items():
            require(isinstance(name, str))
            require(name.casefold() not in seen and all(re.fullmatch(r"[\w][\w. -]*", p) for p in name.split("/")))
            seen.add(name.casefold())
            clean(text)
    elif key == RULES[0]:
        require(set(obj) == {"instructions"} and "<!-- dayshirube:" not in clean(obj["instructions"]))
    elif key == RULES[1]:
        require(set(obj) == {"never"} and isinstance(obj["never"], list))
        for rule in obj["never"]:
            require(clean(rule).strip() and "\n" not in rule and "<!--" not in rule)
    else:
        require(set(obj) == {"goals", "blocks"} and isinstance(obj["goals"], list) and isinstance(obj["blocks"], list))
        for goal in obj["goals"]:
            require(clean(goal).strip() and not re.search(r"[\r\n]", goal))
        occupied = []
        for b in obj["blocks"]:
            require(isinstance(b, dict) and set(b) == {"start","end","title","task","action"})
            for v in b.values():
                if v is not None:
                    require(not re.search(r"[\r\n|]", clean(v)))
            a, z = b["start"], b["end"]
            require(all(isinstance(v, str) and re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d|24:00", v) for v in [a,z]))
            require(a < z and b["title"] and not any(a < end and z > start for start,end in occupied))
            occupied.append((a,z))
    clean(dump(obj))


def replace_text(ws, key, obj, old):
    if key == RULES[0]:
        block = GENERATED.search(old)
        return obj["instructions"] + "\n" + ("\n" + block[0] + "\n" if block else "")
    if key == RULES[1]:
        own = yaml.safe_load(old) or {}
        own["never"] = obj["never"]
        return yaml.safe_dump(own, allow_unicode=True, sort_keys=False)
    import tasks
    text = tasks._daily_edit_text(day(key), old or None, obj["blocks"], "PC間で計画を同期")
    goals = "## 今日のゴール\n" + "".join(f"{i}. {s}\n" for i,s in enumerate(obj["goals"], 1)) + "\n"
    section = re.compile(r"^## 今日のゴール[ \t]*\n.*?(?=^## |\Z)", re.M|re.S)
    text = section.sub(lambda _: goals, text, count=1) if section.search(text) else text.rstrip()+"\n\n"+goals
    require(plan(text) == obj)
    return text


def install(ws, key, obj, before):
    path = safe(ws, key)
    if (match := SKILL.fullmatch(key)):
        path.parent.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
            stage = Path(tmp)/"new"
            for name, text in obj.items():
                task_sync.write(safe(stage, name), text)
            require(files(stage) == obj and local(ws, key) == before, "busy")
            linked = []
            previous = Path(tmp)/"old"
            if path.exists():
                path.rename(previous)
            try:
                stage.rename(path)
                root = ws if match[1] == "skills" else Path.home()
                for base in (".agents/skills", ".claude/skills"):
                    link = root / base / match[2]
                    if link.parent.is_symlink() or link.exists() or link.is_symlink():
                        require(link.resolve() == path.resolve(), "already_here")
                    else:
                        link.parent.mkdir(parents=True, exist_ok=True)
                        try:
                            link.symlink_to(path.resolve(), target_is_directory=True)
                        except OSError:
                            # Windows refuses links to ordinary users. setup.py makes none there either, so the skill stays unlinked.
                            if sys.platform != "win32":
                                raise
                            continue
                        linked.append(link)
                if before is not None:
                    # Keep the displaced version outside the active skills and the shared copy.
                    history = ws / ".bridge" / "portable-history"
                    require(not history.parent.is_symlink() and not history.is_symlink())
                    history.mkdir(parents=True, exist_ok=True)
                    previous.rename(history / (match[2] + "-" + secrets.token_hex(6)))
            except Exception:
                for link in linked:
                    link.unlink(missing_ok=True)
                if path.exists():
                    path.rename(Path(tmp)/"failed")
                if previous.exists():
                    previous.rename(path)
                raise
        return
    old = path.read_text(encoding="utf-8") if path.exists() else None
    new = replace_text(ws, key, obj, old or "")
    require(local(ws, key) == before, "busy")
    undo = {path: old}
    try:
        task_sync.write(path, new)
        if key == RULES[1]:
            import harness
            h = harness.load(ws)
            require(not h["error"])
            for name in ("AGENTS.md", "CLAUDE.md"):
                target = safe(ws, name)
                if target.is_file():
                    undo[target] = target.read_text(encoding="utf-8")
                    task_sync.write(target, harness.put_block(undo[target], harness.rules_block(h)))
    except Exception:
        for target, original in undo.items():
            if original is None:
                target.unlink(missing_ok=True)
            else:
                task_sync.write(target, original)
        raise


HIDDEN = re.compile("[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\U000e0000-\U000e007f]")
RUNS = re.compile(r"https?://|\b(?:python3?|node|npx|npm|pip3?|bash|sh|zsh|curl|wget|sudo|osascript|powershell|git|brew)\s+\S", re.I)
MOST = 100      # items in one press


def pages(key, obj):
    """The text a person reads before they decide, by file. One page without a name for all but skills."""
    if obj is None:
        return {}
    if SKILL.fullmatch(key):
        return obj
    if key == RULES[0]:
        return {"": obj["instructions"]}
    if key == RULES[1]:
        return {"": "\n".join(obj["never"])}
    rows = [f"{b['start']}-{b['end']}  " + " / ".join(str(b[k]) for k in ("title", "task", "action") if b[k]) for b in obj["blocks"]]
    return {"": "\n".join([f"{i}. {goal}" for i, goal in enumerate(obj["goals"], 1)] + rows)}


def visible(line):
    """Characters that hide or reorder text are spelled out, so that the text cannot look like something else."""
    return HIDDEN.sub(lambda m: f"⟨U+{ord(m[0]):04X}⟩", line)


def changes(key, old, new):
    """What would change, by file: rows of [sign, line]. A side that does not exist yet gives the whole text without signs."""
    before, after = pages(key, old), pages(key, new)
    if old is None or new is None:
        return [{"file": name, "lines": [["", visible(line)] for line in text.splitlines()]} for name, text in sorted((before or after).items())]
    found = []
    for name in sorted({*before, *after}):
        a, b = before.get(name), after.get(name)
        if a == b:
            continue
        rows = []
        for line in list(difflib.unified_diff((a or "").splitlines(), (b or "").splitlines(), lineterm="", n=2))[2:]:
            rows.append(["…", ""] if line.startswith("@@") else [line[0].strip(), visible(line[1:])])
        found.append({"file": name, "lines": rows[1:] if rows and rows[0][0] == "…" else rows})
    return found


def cautions(key, mine, theirs, shown):
    """What to look at first before the AI here follows what arrived."""
    old, new = pages(key, mine), pages(key, theirs)
    gone, come = [], []
    for name in {*old, *new}:
        a, b = old.get(name, "").splitlines(), new.get(name, "").splitlines()
        gone += [line for line in a if line not in b]
        come += [line for line in b if line not in a]
    found = []
    if key == RULES[1] and gone:
        found.append("fewer")
    if SKILL.fullmatch(key) and any(not page["file"].lower().endswith((".md", ".txt")) for page in shown):
        found.append("program")
    if any(HIDDEN.search(line) for line in come):
        found.append("hidden")
    if not key.startswith("data/daily/"):
        import skill_grow
        if any(RUNS.search(line) for line in come):
            found.append("command")
        if skill_grow._needs_review(["-" + line for line in gone] + ["+" + line for line in come]):
            found.append("words")
    return found


class Aligned:
    """What this PC and the cloud last had in common, by key. It tells who changed something since. Kept on this PC only."""

    def __init__(self, shared):
        self.path = shared.folder / "portable-aligned"      # no suffix: *.json there are the shared projects
        try:
            kept = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            kept = {}
        self.items = kept if isinstance(kept, dict) else {}

    def get(self, key, unit):
        kept = self.items.get(key)
        return kept if isinstance(kept, dict) and kept.get("unit") == unit else None

    def put(self, key, unit, seq, obj):
        self._save(key, {"unit": unit, "seq": seq, "stamp": stamp(obj)})

    def drop(self, key):
        self._save(key, None)

    def _save(self, key, new):
        if self.items.get(key) != new:
            self.items.pop(key, None)
            if new:
                self.items[key] = new
            task_sync.write(self.path, dump(self.items))


class Desk:
    """One look at everything, or one press. Call it inside shared.locked()."""

    def __init__(self, shared):
        self.ws, self.gate, self.aligned = shared.workspace, shared.gate, Aligned(shared)
        answer = self.gate.ask({"do": "units", "kind": KIND})
        require(answer.get("kinds", {}).get(KIND, 0) >= 1, "unknown_kind")
        self.remote = {m["name"]: {**m, "unit": u} for u, m in answer["units"].items() if m["kind"] == KIND and m["format"] == 1}

    def keys(self):
        """Everything shared, and what could be. Plans of days gone by are only listed while they are shared."""
        found = set(self.remote)
        for base in ("skills", "skills-user"):
            for f in safe(self.ws, base).glob("*/SKILL.md"):
                key = f.parent.relative_to(self.ws).as_posix()
                if SKILL.fullmatch(key) and not f.parent.is_symlink() and not f.is_symlink():
                    found.add(key)
        found.update(name for name in RULES if safe(self.ws, name).is_file())
        for f in safe(self.ws, "data/daily").glob("????-??-??.md"):
            key = "data/daily/" + f.name
            try:
                if f.is_file() and day(key) >= date.today():
                    found.add(key)
            except Refused:
                continue
        return sorted(found)

    def code(self, key, mine, unit, seq):
        return stamp([getattr(self.gate, "identity", ""), key, mine, unit, seq])

    def mine(self, key):
        try:
            mine = local(self.ws, valid(key))
        except (OSError, ValueError):       # not text, or not readable
            raise Refused("unreadable") from None
        if mine is not None:
            validate(key, mine)
        return mine

    def theirs(self, key):
        """The copy in the cloud: (its content or None, its revision, the change number it was read at)."""
        shared = self.remote.get(key)
        if not shared:
            return None, 0, 0
        page = self.gate.pull(shared["unit"], 0)
        field = next((t["fields"].get("snapshot") for t in page["tasks"] if t["task"] == PROJECT), None)
        if not field:                       # sending stopped halfway: nothing is there yet
            return None, 0, page["seq"]
        validate(key, field["v"])
        if SKILL.fullmatch(key):
            for name in field["v"]:
                safe(self.ws / key, name)
        return field["v"], field["r"], page["seq"]

    def look(self, key):
        clean(valid(key))
        shared = self.remote.get(key)
        unit = shared["unit"] if shared else ""
        row = {"key": key, "shared": bool(shared), "changes": [], "cautions": []}
        if key.startswith("data/daily/") and day(key) < date.today():
            return {**row, "state": "past", "code": ""}
        mine, kept = self.mine(key), self.aligned.get(key, unit) if unit else None
        if kept and kept["seq"] == shared["seq"] and mine is not None and stamp(mine) == kept["stamp"]:
            return {**row, "state": "same", "code": self.code(key, mine, unit, shared["seq"])}     # nothing to fetch
        theirs, _, seq = self.theirs(key)
        row["code"] = self.code(key, mine, unit, seq)
        if theirs is None:
            require(mine is not None, "missing")
            return {**row, "state": "new", "changes": changes(key, mine, None)}
        if mine == theirs:
            self.aligned.put(key, unit, seq, mine)
            return {**row, "state": "same"}
        state = ("removed" if kept else "arrived") if mine is None else "both"
        if mine is not None and kept:
            state = "receive" if stamp(mine) == kept["stamp"] else "send" if stamp(theirs) == kept["stamp"] else "both"
        row["changes"] = changes(key, theirs, mine) if state == "send" else changes(key, mine, theirs)
        if state != "send":
            row["cautions"] = cautions(key, mine, theirs, row["changes"])
        return {**row, "state": state}

    def review(self):
        rows = []
        for key in self.keys():
            try:
                rows.append(self.look(key))
            except Refused as exc:
                shown = "" if looks_secret(key) else key
                rows.append({"key": shown, "shared": key in self.remote, "state": "blocked", "why": str(exc), "code": "", "changes": [], "cautions": []})
        return {"items": rows}

    def press(self, key, what, code):
        """Do one thing the person chose, if both sides are still what they saw."""
        valid(key)
        shared = self.remote.get(key)
        unit = shared["unit"] if shared else ""
        if what == "stop":                  # nothing here changes, so it works for a copy that cannot be read as well
            require(unit, "busy")
            self.gate.close(unit)
            del self.remote[key]
            return self.aligned.drop(key)
        mine = self.mine(key)
        theirs, revision, seq = self.theirs(key)
        require(code == self.code(key, mine, unit, seq), "busy")
        if what == "receive" and theirs is not None and mine != theirs:
            install(self.ws, key, theirs, mine)
            return self.aligned.put(key, unit, seq, theirs)
        require(what == "send" and mine is not None and mine != theirs, "busy")
        if not unit:
            unit = self.gate.ask({"do": "open", "kind": KIND, "format": 1, "id": stamp(key), "prefix": "P" + stamp(key)[:18],
                                  "name": key, "number": 1})["unit"]
        done = self.gate.commit(unit, secrets.token_hex(8), {"op": secrets.token_hex(8), "task": PROJECT,
            "kind": "update" if revision else "create", "set": {"snapshot": mine}, "base": {"snapshot": revision}, "logs": []})
        require(done["status"] == "ok" and not done.get("conflicts"), "busy")
        self.aligned.put(key, unit, done["rev"], mine)


def chosen(req):
    rows = req.get("items")
    require(isinstance(rows, list) and 0 < len(rows) <= MOST, "busy")
    require(all(isinstance(r, dict) and isinstance(r.get("key"), str) and r.get("do") in ("send", "receive", "stop") for r in rows), "busy")
    require(len({r["key"] for r in rows}) == len(rows), "busy")
    return rows


def act(shared, req):
    """`portable-review` lists everything with what would change. `portable-apply` does what the person chose, each on its own:
    one that cannot be done is reported and does not stop the others."""
    require(not task_sync.uses_git(shared.workspace), "git_sync")
    with shared.locked():
        if req["action"] == "portable-review":
            return Desk(shared).review()
        require(req["action"] == "portable-apply", "busy")
        rows, desk, results = chosen(req), Desk(shared), []
        for at, row in enumerate(rows):
            why = ""
            try:
                desk.press(row["key"], row["do"], row.get("code"))
            except Refused as exc:
                why = str(exc)
            except (OSError, ValueError):
                why = "write"
            except (Offline, Stopped) as exc:       # the same for the rest
                why = str(exc) if isinstance(exc, Stopped) else "offline"
                results += [{"key": r["key"], "ok": False, "why": why} for r in rows[at:]]
                break
            results.append({"key": row["key"], "ok": not why, "why": why})
        shared.gate.fresh()
        return {"results": results}
