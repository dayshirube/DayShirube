"""Review a single, explicitly chosen skill, set of instructions or day's plan on the two PCs."""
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
from task_sync_gate import looks_secret

KIND = "portable"
SKILL = re.compile(r"(skills(?:-user)?)/([a-zA-Z0-9][a-zA-Z0-9_-]{0,63})")
RULES = ("CLAUDE.md", "data/harness.yaml")
GENERATED = re.compile(r"<!-- dayshirube:harness:begin.*?<!-- dayshirube:harness:end -->", re.S)
SENSITIVE = re.compile(r"(?im)(?:(?:^|[,{])\s*(?:export\s+)?[\"']?[\w-]*(?:password|passwd|token|api[_-]?key|secret|private[_-]?key)[\"']?\s*[:=]\s*\S|-----BEGIN [^\n]*PRIVATE KEY|\[REDACTED\]|://[^/\s]+:[^/\s]+@)")


def require(ok, reason="unreadable"):
    if not ok:
        raise Refused(reason)


def safe(ws, name):
    path = ws
    for part in name.split("/"):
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
    return date.fromisoformat(Path(key).stem)


def valid(key):
    if key not in RULES and not SKILL.fullmatch(key):
        day(key)
    return key


def files(path):
    found = {}
    for child in path.rglob("*"):
        name = child.relative_to(path).as_posix()
        safe(path, name)
        if child.is_dir():
            continue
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


def render(obj):
    if obj is None:
        return ""
    return "\n".join(f"--- {name} ---\n{value if isinstance(value,str) else json.dumps(value,ensure_ascii=False,indent=2)}"
                     for name,value in sorted(obj.items()))


def act(shared, req):
    ws, gate = shared.workspace, shared.gate
    require(not task_sync.uses_git(ws), "git_sync")
    with shared.locked():
        answer = gate.ask({"do":"units", "kind":KIND})
        require(answer.get("kinds",{}).get(KIND, 0) >= 1, "unknown_kind")
        remote = {m["name"]:u for u,m in answer["units"].items() if m["kind"]==KIND and m["format"]==1}
        if req["action"] == "portable-list":
            keys = set(remote)
            for base in ("skills", "skills-user"):
                for f in safe(ws, base).glob("*/SKILL.md"):
                    k = f.parent.relative_to(ws).as_posix()
                    if SKILL.fullmatch(k) and not f.parent.is_symlink() and not f.is_symlink():
                        keys.add(k)
            keys.update(n for n in RULES if safe(ws,n).is_file())
            keys.update("data/daily/"+p.name for p in safe(ws,"data/daily").glob("????-??-??.md") if p.is_file())
            return {"keys":sorted(keys, reverse=True)}
        key = valid(str(req.get("key","")))
        clean(key)
        unit, mine = remote.get(key), local(ws,key)
        if mine is not None:
            validate(key, mine)
        field = None
        if unit:
            field = next((t["fields"].get("snapshot") for t in gate.pull(unit,0)["tasks"] if t["task"]==PROJECT), None)
        theirs = field["v"] if field else None
        if field:
            validate(key, theirs)
            if SKILL.fullmatch(key):
                for name in theirs:
                    safe(ws/key, name)
        code = stamp([getattr(gate, "identity", ""), key, mine, unit, field])
        if req["action"] == "portable-preview":
            a,b = render(mine),render(theirs)
            return dict(code=code, mine=a, theirs=b, unit=bool(unit), same=mine==theirs,
                        diff="\n".join(difflib.unified_diff(a.splitlines(),b.splitlines(),lineterm="")))
        require(req.get("code")==code, "busy")
        if req["action"] == "portable-stop" and unit:
            gate.close(unit)
        elif req["action"] == "portable-receive" and theirs is not None and mine!=theirs:
            install(ws,key,theirs,mine)
        elif req["action"] == "portable-send" and mine is not None and mine!=theirs:
            if not unit:
                unit = gate.ask({"do":"open","kind":KIND,"format":1,"id":stamp(key),"prefix":"P"+stamp(key)[:18],
                                 "name":key,"number":1})["unit"]
            done = gate.commit(unit, secrets.token_hex(8), {"op":secrets.token_hex(8),"task":PROJECT,
                "kind":"update" if field else "create","set":{"snapshot":mine},
                "base":{"snapshot":field["r"] if field else 0},"logs":[]})
            require(done["status"]=="ok" and not done.get("conflicts"),"busy")
        else:
            raise Refused("busy")
        gate.fresh()
        return {}
