"""Opt-in PC metrics. The distribution endpoint stays disabled pending rollout."""
import datetime as dt
import http.client
import json
import os
from pathlib import Path
import random
import secrets
import sqlite3
import threading
import time
from contextlib import contextmanager

RELEASE_HOST = ""
CONSENT_VERSION = "2"
ACCEPT = "accept-v" + CONSENT_VERSION
LOCK = threading.Lock()
WORKER = None


def config():
    test = os.getenv("DAYSHIRUBE_METRICS_TEST_DIR")
    if test and Path(test).is_absolute():
        return Path(test), "127.0.0.1", int(os.getenv("DAYSHIRUBE_METRICS_TEST_PORT", "0"))
    if RELEASE_HOST and Path(__file__).resolve().parent.joinpath("metrics.release").is_file():
        return Path.home()/".dayshirube"/"usage", RELEASE_HOST, None
    return Path.home()/".dayshirube"/"usage", "", 0


@contextmanager
def database(folder):
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    db = sqlite3.connect(folder/"usage.db", timeout=6)
    try:
        db.execute("PRAGMA secure_delete=ON")
        db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY,value TEXT)")
        db.execute("CREATE TABLE IF NOT EXISTS pending (payload TEXT PRIMARY KEY,created REAL,due REAL)")
        yield db
        db.commit()
    finally:
        db.close()


def record(db, state, stage, day, now):
    week = day - dt.timedelta(days=day.weekday())
    last = state.get(stage)
    if last and last >= str(day):
        return
    previous = dt.date.fromisoformat(last) if last else None
    first = state.setdefault(stage+"Start", str(week))
    age = (week - dt.date.fromisoformat(first)).days // 7
    week_first = not previous or previous < week
    event = dict(v=1, day=str(day), stage=stage, weekFirst=week_first,
                 monthFirst=not last or last[:7] != str(day)[:7],
                 milestone=f"W{age}" if week_first and age in (0,1,4) else "",
                 receipt=secrets.token_hex(16))
    db.execute("INSERT INTO pending VALUES (?,?,?)", (json.dumps(event),now,now+random.randint(10,120)))
    state[stage] = str(day)


AUDIENCES = ("general", "self", "test")


def local_summary(db, today):
    week = today - dt.timedelta(days=today.weekday())
    periods = (today, week, today.replace(day=1))
    counts = [db.execute("SELECT count(*), coalesce(sum(work),0) FROM days WHERE day BETWEEN ? AND ?",
                         (str(start), str(today))).fetchone() for start in periods]
    return dict(day=str(today), view=[v for v, _ in counts], work=[w for _, w in counts])


def handle(action, workspace=None, expected=None):
    global WORKER
    if action not in ("state", "summary", ACCEPT, "decline", "view", "work", *AUDIENCES):
        raise ValueError("Invalid metrics action")
    # Dev shares an OS account with the everyday app. Never open its database.
    if workspace and (Path(workspace).resolve().parent / ".dayshirube-dev").is_file():
        return dict(enabled=False, audience="test", locked=True)
    cfg = config()
    folder, host, port = cfg
    if not host and action not in AUDIENCES and not (folder / "usage.db").exists():
        return dict(enabled=False, audience="general")
    now = time.time()
    today = dt.date.today()
    with database(folder) as db:
        state = dict(db.execute("SELECT * FROM state"))
        audience = state.get("audience", "general")
        if audience not in AUDIENCES or (expected is not None and expected != audience):
            raise ValueError("Invalid or stale audience")
        db.execute("CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, work INTEGER NOT NULL)")
        db.execute("DELETE FROM pending WHERE created<=?", (now-72*3600,))
        if action in (ACCEPT, "decline") and audience != "general":
            raise ValueError("Only general users can share")
        switching = action in AUDIENCES and action != audience
        # Keep local history and refusals. Never carry an old opt-in or queue forward.
        if state.get("version") == "1" and audience in ("self", "test"):
            state["version"] = CONSENT_VERSION
        if switching or action == "decline" or state.get("version") != CONSENT_VERSION:
            refused = not switching and state.get("choice") == "off"
            db.execute("DELETE FROM pending")
            db.execute("DELETE FROM days")
            db.execute("DELETE FROM state")
            if switching:
                audience = action
            state = {"version":CONSENT_VERSION, "audience":audience}
            if refused or action == "decline" or audience == "test":
                state["choice"] = "off"
            elif switching and audience == "self":
                state["choice"] = "on"
        general = audience == "general" and bool(host)
        if action == ACCEPT and general:
            state["choice"] = "on"
        active = (general or audience == "self") and state.get("choice") == "on"
        if audience == "self":
            cutoff = today.replace(year=today.year-1, day=1)
            db.execute("DELETE FROM days WHERE day < ?", (str(cutoff),))
            if active and action in ("work", "view"):
                db.execute("""INSERT INTO days VALUES (?,?) ON CONFLICT(day)
                              DO UPDATE SET work=max(work,excluded.work)""", (str(today), int(action == "work")))
        elif general and active and action in ("work", "view"):
            record(db,state,"view",today,now)
            if action == "work":
                record(db,state,"work",today,now)
        db.executemany("INSERT OR REPLACE INTO state VALUES (?,?)", state.items())
        if action == "summary":
            return dict(audience=audience, local=local_summary(db,today) if audience == "self" and active else None)
        queue = [json.loads(r[0]) for r in db.execute("SELECT payload FROM pending")] if general and action == "state" else []
    if general and active and port != 0:
        with LOCK:
            if not WORKER or not WORKER.is_alive():
                WORKER = threading.Thread(target=worker,args=(cfg,),daemon=True)
                WORKER.start()
    return dict(enabled=general, audience=audience, choice=state.get("choice") if general or active else "off",
                pending=queue, test=bool(host and port is not None))


def deliver(cfg):
    folder,host,port = cfg
    if not host:
        return
    with database(folder) as db:
        now = time.time()
        db.execute("DELETE FROM pending WHERE created<=?",(now-72*3600,))
        state = dict(db.execute("SELECT * FROM state"))
        if (state.get("audience", "general") != "general" or
                state.get("choice") != "on" or state.get("version") != CONSENT_VERSION):
            return
        row = db.execute("SELECT payload FROM pending WHERE due<=? ORDER BY created LIMIT 1",(now,)).fetchone()
        if not row:
            return
        conn = http.client.HTTPSConnection(host,timeout=3) if port is None else http.client.HTTPConnection(host,port,timeout=3)
        try:
            conn.request("POST","/v1/count",row[0],{"Content-Type":"application/json"})
            status = conn.getresponse().status
        except (OSError,http.client.HTTPException):
            status = 503
        finally:
            conn.close()
        if status in (204,400):
            db.execute("DELETE FROM pending WHERE payload=?",row)
        else:
            db.execute("UPDATE pending SET due=? WHERE payload=?",(now+random.randint(900,3600),row[0]))


def worker(cfg):
    while True:
        time.sleep(30)
        try:
            deliver(cfg)
        except (OSError,sqlite3.Error):
            time.sleep(60)
