"""Local, expiring observations of skill versions. Never infer an edit time."""
from pathlib import Path
import json
import time
import uuid

import ai_history
import skill_grow as grow


def observe(ws, entries, *, known=False, at=None):
    """Entries are (key, skill name, content digest). Only store opaque location keys."""
    now = time.time() if at is None else at
    with ai_history._db(ws) as db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM effect_settings WHERE key='disabled'").fetchone():
            return
        for key, name, digest in entries:
            prior = db.execute("SELECT at,version FROM skill_seen WHERE key=?", (key,)).fetchone()
            if not known and prior and prior[0] > now - ai_history.RETENTION and digest != prior[1]:
                change = dict(id=uuid.uuid4().hex, skill=name, key=key, start=prior[0], at=now,
                              before=prior[1], after=digest, detected=True, reverted=None)
                db.execute("INSERT INTO skill_detected VALUES(?,?)", (now, json.dumps(change)))
            db.execute("INSERT OR REPLACE INTO skill_seen VALUES(?,?,?)", (key, now, digest))


def record(ws, scope, name, digest, *, known=False, at=None):
    try:
        observe(ws, [(grow._version(scope + "/" + name), name, digest)], known=known, at=at)
    except ai_history._ERRORS:
        ai_history._warn(ws)


def scan(ws, folders):
    """Caller holds the skill change lock. Do not follow unregistered links."""
    with ai_history._db(ws) as db:
        if db.execute("SELECT 1 FROM effect_settings WHERE key='disabled'").fetchone():
            return
    entries = []
    for scope, root in grow._roots(ws, folders).items():
        if not root.is_dir() or root.resolve() != root:
            continue
        for doc in root.glob("*/SKILL.md"):
            name = doc.parent.name
            try:
                if (grow.child(root, Path(grow._name(name)) / "SKILL.md") != doc
                        or not doc.is_file() or doc.stat().st_size > 2_000_000):
                    continue
                entries.append((grow._version(grow._version(scope) + "/" + name), name,
                                grow._version(doc.read_text(encoding="utf-8"))))
            except (OSError, ValueError):
                continue
    observe(ws, entries)


def detected(ws):
    with ai_history._db(ws) as db:
        return [json.loads(body) for body, in db.execute(
            "SELECT body FROM skill_detected WHERE at>? ORDER BY at DESC", (time.time()-ai_history.RETENTION,))]
