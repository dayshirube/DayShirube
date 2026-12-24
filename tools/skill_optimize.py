"""Optional weekly optimization of personal procedures, without executing skill code."""
from __future__ import annotations

from contextlib import contextmanager
import datetime as dt
import difflib
import json
import re
import time
import uuid

import ai_history
import skill_feedback as feedback
import skill_grow as grow
import skill_health as health
import skill_trials
import skill_versions
from contained_paths import child

CONDITIONAL = re.compile(r"とき|ときどき|場合|際に|だけで起きる|\b(?:if|when|troubleshooting)\b", re.I)
PROTECTED = re.compile(r"必ず|禁止|厳守|秘密|機密|パスワード|認証|権限|許可|承認|確認|個人情報|支払|送信|"
                       r"\b(?:always|must|never|secret|password|key|token|credential|mandatory)\b", re.I)


def target(scope, name):
    return grow._version(scope + "/" + name)


def config_file(ws):
    return child(ws, ".bridge/skill_optimization.json")


def config(ws):
    return grow._read_proposal(config_file(ws)) or {}


def update(ws, key, **changes):
    data = config(ws)
    data.setdefault(key, {}).update(changes)
    grow._write(config_file(ws), json.dumps(data), private=True)


def eligible(path, scope, flags):
    return (scope in ("workspace", "user") and not flags.intersection(health.REVIEW | {"imported", "secrets"})
            and not (path.parent / ".override.json").exists())


def candidate(text):
    # Only collapse adjacent, identical prose paragraphs outside fenced blocks.
    blocks = re.split(r"(\n\n+)", text)
    fence = False
    for i in range(0, len(blocks)-2, 2):
        block = blocks[i]
        for line in block.splitlines():
            if re.match(r"^\s*(?:`{3}|~{3})", line):
                fence = not fence
        if (not fence and len(block) >= 40 and block == blocks[i+2] and re.fullmatch(r"[^\W\d_][^\n<>\[\]`]+", block)
                and not PROTECTED.search(block) and not grow._needs_review(["-" + block])):
            return "".join(blocks[:i]+blocks[i+2:]), None
    if len(text) < 5000:
        return None
    headings = list(health.sections(text))
    for i, (start, level, title) in enumerate(headings):
        if level != 3 or not CONDITIONAL.search(title):
            continue
        end = headings[i+1][0] if i+1 < len(headings) else len(text)
        body = text[start:end]
        if (len(body) < 300 or (i+1 < len(headings) and headings[i+1][1] > level)
                or PROTECTED.search(body) or grow._needs_review(["-" + line for line in body.splitlines()])
                or re.search(r"\]\(|https?://|<(?!file>)|\$\(|\.{2}/|^\s*(?:`{3}|~{3})", body, re.M)):
            continue
        file = ref_name(body)
        label = "該当する場合は必ず読む" if re.search("[ぁ-龥]", title) else "Read when applicable"
        new = text[:start] + f"### {title}\n\n[{label}]({file})\n\n" + text[end:]
        return new, dict(title=title, body=body)
    return None


def ref_name(body):
    return "detail-" + grow._version(body)[:20] + ".md"


def ref_path(path, body):
    return child(path.parent, ref_name(body))


def intact(path, row):
    body = row.get("detail")
    if not body:
        return True
    try:
        return ref_path(path, body).read_bytes() == body.encode()
    except (ValueError, OSError):
        return False


def create_ref(path, body):
    file = ref_path(path, body)
    with file.open("xb") as dest:
        try:
            file.chmod(0o600)
            dest.write(body.encode())
            dest.flush()
        except OSError:
            file.unlink(missing_ok=True)
            raise


@contextmanager
def remove_ref(path, row):
    body = row.get("detail")
    if not body:
        yield
        return
    if not intact(path, row):
        raise ValueError("The reference changed. Restore cancelled.")
    file = ref_path(path, body)
    file.unlink()
    try:
        yield
    except Exception:
        create_ref(path, body)
        raise


def prepare(ws, folders, name, scope, *, allow_empty=False):
    path = grow._skill(ws, folders, name, scope)
    if not path:
        raise ValueError("Missing skill")
    text, flags, _, _ = health.inspect(path)
    import secrets_vault
    if not eligible(path, scope, flags) or secrets_vault.redact(text) != text or ai_history.no_record(text):
        raise ValueError("Review required")
    plan = candidate(text)
    if not plan:
        # Weekly monitoring may start on an already tidy, fully checked version.
        return (path, text, None, None) if allow_empty else None
    new, section = plan
    if section and ref_path(path, section["body"]).exists():
        raise ValueError("Reference already exists")
    if grow._front(text) != grow._front(new):
        raise ValueError("Header changed")
    return path, text, new, section


def run(ws, folders, name, scope, *, ask=None, automatic=False):
    key = target(scope, name)
    with grow.change_lock(ws):
        plan = prepare(ws, folders, name, scope)
        if not plan:
            return {"state": "none"}
        path, old, new, section = plan
        state = config(ws).get(key, {})
        if automatic and state.get("version") != grow._version(old):
            update(ws, key, enabled=False, result={"state": "changed"})
            return {"state": "changed"}
        if automatic and not state.get("enabled"):
            return {"state": "off"}
        if state.get("started", 0) > time.time()-1800:
            raise ValueError("Another trial is running")
        ticket = uuid.uuid4().hex
        update(ws, key, started=time.time(), ticket=ticket, result={"state": "running"})
    result = {"state": "failed"}
    try:
        def guarded_call(payload, prompt):
            if config(ws).get(key, {}).get("ticket") != ticket:
                raise ValueError("Trial cancelled")
            return (ask or grow._ask_ai)(payload, prompt)
        scores = skill_trials.compare(old, new, section, guarded_call)
        result = dict(scores, state="passed" if scores["passed"] else "hold")
        with grow.change_lock(ws):
            state = config(ws).get(key, {})
            if state.get("ticket") != ticket or prepare(ws, folders, name, scope) != plan:
                result["state"] = "changed"
            elif automatic and scores["passed"] and state.get("enabled"):
                diff = "\n".join(difflib.unified_diff(old.splitlines(), new.splitlines(), lineterm=""))
                p = dict(id=ticket, optimized=True, skill=name, scope=scope, new=new, summary="条件別の手順を分割" if section else "重複する段落を整理",
                         diff=diff, detail=section["body"] if section else None)
                with skill_versions.adoption(ws, p, old, True, False):
                    if section:
                        create_ref(path, section["body"])
                    try:
                        if path.read_text(encoding="utf-8") != old:
                            raise ValueError("Concurrent edit")
                        grow._write(path, new)
                    except Exception:
                        if section and intact(path, p):
                            ref_path(path, p["detail"]).unlink()
                        raise
                update(ws, key, version=grow._version(new))
                result["state"] = "adopted"
        return result
    except Exception:
        result = {"state": "failed"}
        return result
    finally:
        with grow.change_lock(ws):
            if config(ws).get(key, {}).get("ticket") == ticket:
                update(ws, key, result=result, started=0, checked=time.time())


def report(ws, folders):
    rows = health.scan(ws, folders, record=True)
    followups = feedback.followups(ws)
    settings = config(ws)
    for row in rows:
        scope, name = row["scope"], row["name"]
        state = settings.get(target(scope, name), {})
        row["followup"] = followups.get(target(grow._version(scope), name))
        row.update(enabled=state.get("enabled", False), result=state.get("result"), plan="", can_weekly=False)
        if scope in ("workspace", "user") and not row["review"]:
            try:
                plan = prepare(ws, folders, name, scope)
                row["can_weekly"] = True
                if plan:
                    row["plan"] = "split" if plan[3] else "compact"
                    if plan[3]:
                        row["line"] = 1 + plan[1][:plan[1].index(plan[3]["body"])].count("\n")
            except (OSError, ValueError, RuntimeError):
                pass
    with ai_history._db(ws) as db:
        conversation = bool(feedback.since(db))
    return dict(rows=rows, conversation=conversation)


def action(ws, folders, req):
    act = req["action"]
    if act == "health":
        return dict(report=report(ws, folders))
    if act == "conversation":
        feedback.configure(ws, req.get("enabled"))
        return {}
    name = grow._name(req.get("name") or "")
    scope = req.get("scope")
    if scope not in ("user", "workspace"):
        raise ValueError("Unsupported skill")
    if act == "trial":
        return dict(result=run(ws, folders, name, scope))
    if act != "optimize" or type(req.get("enabled")) is not bool:
        raise ValueError("Invalid option")
    with grow.change_lock(ws):
        plan = prepare(ws, folders, name, scope, allow_empty=True) if req["enabled"] else None
        update(ws, target(scope, name), enabled=req["enabled"], ticket=None, started=0,
               version=grow._version(plan[1]) if plan else None)
    return {}


def schedule(ws, folders):
    # One skill per day at most. A failed or interrupted trial also spends the slot.
    settings = config(ws)
    day = dt.date.today().isoformat()
    if settings.get("_daily", {}).get("day") == day:
        return
    for scope, path in health.inventory(ws, folders):
        name = path.parent.name
        key = target(scope, name)
        entry = settings.get(key, {})
        if not entry.get("enabled") or time.time()-entry.get("checked", 0) < 7*86400:
            continue
        with grow.change_lock(ws):
            current = config(ws)
            if current.get("_daily", {}).get("day") == day:
                return
            if current.get(key) != entry or entry.get("started", 0) > time.time()-1800:
                continue
            try:
                _, text, proposed, _ = prepare(ws, folders, name, scope, allow_empty=True)
            except ValueError:
                # A newly disallowed version must not stay enrolled.
                update(ws, key, enabled=False, result={"state": "changed"})
                continue
            except (OSError, RuntimeError):
                continue
            if entry.get("version") != grow._version(text):
                update(ws, key, enabled=False, result={"state": "changed"})
                continue
            if proposed is None:
                # Keep the previous comparison and leave today's AI slot available.
                update(ws, key, checked=time.time())
                continue
            update(ws, "_daily", day=day)
        run(ws, folders, name, scope, automatic=True)
        break


def daily(ws, folders, profile):
    if grow.enabled(profile):
        health.scan(ws, folders, record=True)
    if config_file(ws).exists():
        schedule(ws, folders)
