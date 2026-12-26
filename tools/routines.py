"""Work that starts by itself: a pack declares it, the person turns it on in Settings > Automatic (docs/routines.md).

pack.yaml:
  routines:
    - id: today
      title: 今日の号を作る
      when: {every: daily, at: "07:00"}      # the suggested schedule. The person can change it
      done: {file: data/x/{date}.json, has: "text"}   # made already = nothing to do; not made after the run = failed
      ask: |                                 # the request sent to a new chat
        ...

Settings are kept in data/routines.json and the last run of each item in .bridge/routines.json (this PC only).
This module holds the rules. tools/parts/42_routines.py starts the chats.
"""
from __future__ import annotations

import calendar
import datetime as dt
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import threading

EVERY = ("daily", "workdays", "week", "month")
WEEK = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
AT = re.compile(r"(?:[01]\d|2[0-3]):[0-5]\d")
ID = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")
MAX_PER_PACK = 3
MAX_TRIES = 2
RETRY_AFTER = dt.timedelta(minutes=30)
CATCH_UP_DAYS = 6
LOCK = threading.RLock()


def schedule(value) -> dict:
    """A checked {every, week, day, at}. Raises ValueError."""
    value = value if isinstance(value, dict) else {}
    every, at = value.get("every", "daily"), str(value.get("at", "07:00"))
    week, day = value.get("week", ["mon"]), value.get("day", 1)
    week = [week] if isinstance(week, str) else week
    if every not in EVERY:
        raise ValueError("くり返しは daily・workdays・week・month で指定してください")
    if not AT.fullmatch(at):
        raise ValueError("時刻は 00:00〜23:59 で指定してください")
    if not isinstance(week, list) or not week or any(x not in WEEK for x in week):
        raise ValueError("曜日を1つ以上選んでください")
    if isinstance(day, bool) or not isinstance(day, int) or not 1 <= day <= 31:
        raise ValueError("日は 1〜31 で指定してください")
    return {"every": every, "week": [x for x in WEEK if x in week], "day": day, "at": at}


def declared(value) -> list[dict]:
    """The `routines` of a pack.yaml, checked."""
    out = []
    if value is not None and not isinstance(value, list):
        raise ValueError("routines は {id, title, ask} の並びにしてください")
    for x in value or []:
        if not isinstance(x, dict) or not ID.fullmatch(str(x.get("id") or "")):
            raise ValueError("routines の id は英小文字・数字・ハイフンにしてください")
        title, ask = str(x.get("title") or "").strip(), str(x.get("ask") or "").strip()
        if not title or not ask or len(ask) > 4000:
            raise ValueError("routines には title と ask（4000文字まで）が必要です")
        done = x.get("done")
        done = {"file": done} if isinstance(done, str) else done
        if done is not None:
            file = done.get("file") if isinstance(done, dict) else None
            if not isinstance(file, str) or not file.startswith("data/") or ".." in Path(file).parts:
                raise ValueError("routines の done は data/ の中のファイルにしてください")
            done = {"file": file, "has": str(done.get("has") or "")}
        out.append({"id": x["id"], "title": title[:60], "note": str(x.get("note") or "").strip()[:140], "ask": ask,
                    "when": schedule(x.get("when")), "done": done})
    if len({x["id"] for x in out}) != len(out):
        raise ValueError("routines の id が重なっています")
    if len(out) > MAX_PER_PACK:
        raise ValueError(f"routines は {MAX_PER_PACK} 件までにしてください")
    return out


def fill(text: str, day: dt.date, turn: dt.date | None = None) -> str:
    """day: when it runs. turn: the scheduled day, which is earlier when the work is caught up."""
    monday = day - dt.timedelta(days=day.weekday())
    for key, value in {"date": day.isoformat(), "slot": (turn or day).isoformat(), "week": day.strftime("%G-w%V"), "month": day.strftime("%Y-%m"),
                       "monday": monday.isoformat(), "sunday": (monday + dt.timedelta(days=6)).isoformat()}.items():
        text = text.replace("{" + key + "}", value)
    return text


def ask_sha(item: dict) -> str:
    return sha256(item["ask"].encode("utf-8")).hexdigest()


def _on_day(cfg: dict, day: dt.date, is_workday) -> bool:
    if cfg["every"] == "workdays":
        return bool(is_workday(day))
    if cfg["every"] == "week":
        return WEEK[day.weekday()] in cfg["week"]
    if cfg["every"] == "month":   # the 31st is the last day in shorter months
        return day.day == min(cfg["day"], calendar.monthrange(day.year, day.month)[1])
    return True


def _start(cfg: dict, day: dt.date) -> dt.datetime:
    return dt.datetime.combine(day, dt.time.fromisoformat(cfg["at"]))


def slot(cfg: dict, now: dt.datetime, is_workday) -> dt.date | None:
    """The day whose turn has come. The app may have been closed at that time, so any later moment of the day counts.
    Weekly (one day) and monthly work is also caught up on the following days; daily work of yesterday is not."""
    rare = cfg["every"] == "month" or (cfg["every"] == "week" and len(cfg["week"]) == 1)
    for back in range(CATCH_UP_DAYS + 1 if rare else 1):
        day = now.date() - dt.timedelta(days=back)
        if _on_day(cfg, day, is_workday) and _start(cfg, day) <= now:
            since = cfg.get("since")   # turned on after today's time: the first run is the next turn
            return day if not since or _start(cfg, day) >= dt.datetime.fromisoformat(since) else None
    return None


def next_run(cfg: dict, now: dt.datetime, is_workday) -> str | None:
    for ahead in range(63):
        day = now.date() + dt.timedelta(days=ahead)
        if _on_day(cfg, day, is_workday) and _start(cfg, day) > now:
            return _start(cfg, day).isoformat(timespec="minutes")
    return None


def _read(path: Path) -> dict:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    if not isinstance(value, dict):
        raise ValueError(f"{path.name} の中身を確認してください")
    return value


def _write(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    os.replace(tmp, path)


class Routines:
    """items: callable returning [{key, pack, pack_name, official, **declared}] of the packs in use.
    An item of the core may have needed(): False means that there is nothing to do now, so no AI is started."""

    def __init__(self, root: Path, items, is_workday, launch, watch):
        self.root, self.items, self.is_workday = Path(root), items, is_workday
        self.launch = launch   # (item, cfg, message) -> job id. Raises when the chat cannot start
        self.watch = watch     # job id -> None while running, else {"state": done|failed|stopped, "error", "session"}
        self.conf_path, self.state_path = self.root / "data" / "routines.json", self.root / ".bridge" / "routines.json"

    # settings
    def config(self, item: dict, saved: dict | None = None) -> dict:
        row = (_read(self.conf_path) if saved is None else saved).get(item["key"])
        row = row if isinstance(row, dict) else {}
        try:
            when = schedule({**item["when"], **{k: row[k] for k in ("every", "week", "day", "at") if k in row}})
        except ValueError:
            when = item["when"]
        cfg = {**when, "on": row.get("on") is True, "since": row.get("since"),
               **{k: str(row.get(k) or "") for k in ("agent", "model", "effort")}}
        # A pack from outside the app must not change what it asks for after the person agreed to it.
        cfg["changed"] = cfg["on"] and not item["official"] and row.get("ask") != ask_sha(item)
        return cfg

    def save(self, key: str, change: dict, now: dt.datetime | None = None) -> None:
        item = self.get(key)
        with LOCK:
            rows = _read(self.conf_path)
            cfg = self.config(item, rows)
            row = {k: cfg[k] for k in ("on", "every", "week", "day", "at", "agent", "model", "effort", "since")}
            for k in ("agent", "model", "effort"):
                if k in change:
                    if not isinstance(change[k], str) or len(change[k]) > 120:
                        raise ValueError("AI の設定を確認してください")
                    row[k] = change[k]
            if "agent" in change and change["agent"] != cfg["agent"]:   # model names belong to one AI
                row.update({k: change.get(k, "") for k in ("model", "effort")})
            row.update(schedule({**row, **{k: change[k] for k in ("every", "week", "day", "at") if k in change}}))
            if "on" in change:
                if not isinstance(change["on"], bool):
                    raise ValueError("on は true か false")
                row["on"] = change["on"]
            moved = any(row[k] != cfg[k] for k in ("every", "week", "day", "at"))
            if row["on"] and (moved or cfg["changed"] or not cfg["on"]):
                row["since"] = (now or dt.datetime.now()).isoformat(timespec="seconds")
            # Only turning it on is an agreement to the request text
            row["ask"] = ask_sha(item) if change.get("on") is True else (rows.get(key) or {}).get("ask")
            rows[key] = row
            _write(self.conf_path, rows)

    def get(self, key: str) -> dict:
        for item in self.items():
            if item["key"] == key:
                return item
        raise ValueError("自動の仕事が見つかりません")

    # runs
    def made(self, item: dict, day: dt.date, turn: dt.date | None = None) -> bool | None:
        """None when the pack does not say how to tell."""
        if not item["done"]:
            return None
        path = self.root / fill(item["done"]["file"], day, turn)
        try:
            return path.is_file() and (not item["done"]["has"] or fill(item["done"]["has"], day, turn) in path.read_text(encoding="utf-8"))
        except (OSError, UnicodeError):
            return False

    @staticmethod
    def idle(item: dict) -> bool:
        return bool(item.get("needed")) and not item["needed"]()

    def _turn(self, cfg: dict, now: dt.datetime) -> dt.date:
        """The turn a run started now would be for."""
        return slot({**cfg, "since": None}, now, self.is_workday) or now.date()

    def _collect(self, items: dict, state: dict, now: dt.datetime) -> bool:
        """Take the result of a finished run. True while one is still running."""
        running = False
        for key, row in state.items():
            if row.get("state") != "running":
                continue
            result = self.watch(row.get("job"))
            if result is None:
                running = True
                continue
            row.update(result, ended=now.isoformat(timespec="seconds"))
            if key in items:
                made = self.made(items[key], dt.date.fromisoformat(row["day"]), dt.date.fromisoformat(row["slot"]))
                if made:   # also when the app was restarted before the end
                    row.update(state="done", error="")
                elif made is False and row["state"] == "done":
                    row.update(state="failed", error="作業は終わりましたが、できあがりを確認できませんでした")
        return running

    def _launch(self, item: dict, cfg: dict, state: dict, day: dt.date, now: dt.datetime, by: str) -> None:
        prior = state.get(item["key"]) or {}
        tries = prior.get("tries", 0) + 1 if by == "auto" and prior.get("slot") == day.isoformat() else 1
        row = {"slot": day.isoformat(), "day": now.date().isoformat(), "tries": tries, "by": by,
               "at": now.isoformat(timespec="seconds"), "session": None, "error": ""}
        try:
            row.update(state="running", job=self.launch(item, cfg, fill(item["ask"], now.date(), day)))
        except Exception as exc:
            row.update(state="failed", error=str(exc)[:300], ended=row["at"])
        state[item["key"]] = row

    def tick(self, now: dt.datetime | None = None, ready=lambda cfg: True) -> str | None:
        """Start at most one item whose turn has come. ready(cfg) says whether its AI can take work now."""
        now = now or dt.datetime.now()
        with LOCK:
            items = {x["key"]: x for x in self.items()}
            state, saved = _read(self.state_path), _read(self.conf_path)
            before, started = json.dumps(state), None
            if not self._collect(items, state, now):
                for key, item in items.items():
                    cfg, row = self.config(item, saved), state.get(key) or {}
                    day = slot(cfg, now, self.is_workday) if cfg["on"] and not cfg["changed"] else None
                    if not day:
                        continue
                    if row.get("slot") == day.isoformat():
                        if row["state"] != "failed" or row.get("tries", 0) >= MAX_TRIES:
                            continue
                        if now < dt.datetime.fromisoformat(row.get("ended") or row["at"]) + RETRY_AFTER:
                            continue
                    if self.made(item, now.date(), day):   # made by hand or on another PC
                        state[key] = {"slot": day.isoformat(), "day": now.date().isoformat(), "state": "made", "tries": 0,
                                      "at": now.isoformat(timespec="seconds"), "session": None, "error": ""}
                        continue
                    if self.idle(item) or not ready(cfg):   # idle: looked at again later the same day
                        continue
                    self._launch(item, cfg, state, day, now, "auto")
                    started = key
                    break
            if json.dumps(state) != before:
                _write(self.state_path, state)
            return started

    def run(self, key: str, now: dt.datetime | None = None) -> None:
        now, item = now or dt.datetime.now(), self.get(key)
        if self.idle(item):
            raise ValueError("今は対象がありません")
        with LOCK:
            state = _read(self.state_path)
            if self._collect({key: item}, state, now):
                raise ValueError("ほかの自動の仕事が動いています。終わってから試してください")
            cfg = self.config(item)
            self._launch(item, cfg, state, self._turn(cfg, now), now, "manual")
            _write(self.state_path, state)
            if state[key]["state"] == "failed":
                raise ValueError(state[key]["error"])

    def status(self, now: dt.datetime | None = None) -> list[dict]:
        now = now or dt.datetime.now()
        with LOCK:
            state, saved = _read(self.state_path), _read(self.conf_path)
        out = []
        for item in self.items():
            cfg = self.config(item, saved)
            last = state.get(item["key"])
            out.append({**{k: item[k] for k in ("key", "pack", "pack_name", "title", "note", "ask", "official")}, **cfg,
                        "made": self.made(item, now.date(), self._turn(cfg, now)) is True,
                        "idle": self.idle(item),
                        "next": next_run(cfg, now, self.is_workday) if cfg["on"] and not cfg["changed"] else None,
                        "last": {k: last.get(k) for k in ("state", "at", "error", "session", "found")} if last else None})
        return out
