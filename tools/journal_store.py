"""Bookkeeping screen boundary. No workspace code is loaded by the server."""
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import date, datetime, timezone
import json
import getpass
import os
import re

from secrets_vault import redact_record


_workspace = ContextVar("journal_workspace", default=None)


@contextmanager
def access(ws):
    # Same lock as the import and evidence CLI. Never expose half an import.
    fd = None
    try:
        if os.name == "posix":
            import fcntl
            fd = os.open(ws, os.O_RDONLY)
            fcntl.flock(fd, fcntl.LOCK_EX)
        if (ws / "data/pack-store/bookkeeping/.journal-undo").exists():
            raise PermissionError("Journal recovery required before opening the books")
        token = _workspace.set(ws)
        try:
            yield
        finally:
            _workspace.reset(token)
    finally:
        if fd is not None:
            os.close(fd)


def require(ok):
    if not ok:
        raise PermissionError("Invalid or unapproved journal change")


def active(e):
    return e["status"] != "void" and not e.get("reverses") and not e.get("reversed_by")


def rows(data):
    require(isinstance(data, dict) and isinstance(data.get("entries"), list))
    result = {}
    for e in data["entries"]:
        require(isinstance(e, dict) and isinstance(e.get("id"), str) and e["id"] and e["id"] not in result)
        result[e["id"]] = e
    return result


def validate(key, current, value, reviewed):
    _check(key, current, value, reviewed)
    ws = _workspace.get()
    validate_accounts(ws, key, current, value)
    if ws is not None:
        import journal_owner
        journal_owner.authorize(ws, key, current, value, reviewed)


# Independent allowlist: never import Python from a workspace pack.
BUILTINS = frozenset("""
現金 普通預金 Stripe残高 Stripe係争金 売掛金 前払金 工具器具備品 開業費 事業主貸
買掛金 未払金 前受金 預り金 借入金 事業主借 元入金 為替差益 為替差損 売上高 雑収入
仕入高 租税公課 荷造運賃 水道光熱費 旅費交通費 通信費 広告宣伝費 接待交際費
損害保険料 修繕費 消耗品費 減価償却費 福利厚生費 給料賃金 外注工賃 利子割引料
地代家賃 貸倒金 支払手数料 新聞図書費 研修費 雑費 開業費償却 固定資産除却損
""".split())


def _migration_profile(key, current, books, settings, extra, profile):
    """Limit frozen definitions to journal accounts and possible opening balances."""
    year = key[:4]
    required = {item["name"] for item in current.get("account_profile", [])}
    for row in current["entries"]:
        require(row["date"][:7] == key)
        required.update((row["dr"], row["cr"]))
    opening = settings.get("opening") or {}
    start = max((y for y, amounts in opening.items() if amounts and y <= year), default="")
    possible = set()
    if start == year:
        required.update(opening[year])
    else:
        # Earlier income and expense accounts are closed to capital.
        possible.update(opening.get(start, {}))
        for month, book in books.items():
            if start <= month[:4] < year:
                for row in book["entries"]:
                    if row["status"] == "ok":
                        possible.update((row["dr"], row["cr"]))
        possible = {n for n in possible if extra.get(n, {}).get("type") in ("asset", "liability", "equity")}
    require(isinstance(profile, list) and all(isinstance(item, dict) and
            isinstance(item.get("name"), str) for item in profile))
    names = {item["name"] for item in profile}
    require(len(names) == len(profile) and required - BUILTINS <= names <= (required | possible) & extra.keys())
    expected = [extra[n] for n in sorted(names)]
    require(json.dumps(expected, sort_keys=True) == json.dumps(profile, sort_keys=True))


def validate_accounts(ws, key, current, value, *, migrating=False):
    year = int(key[:4])
    settings, books = {}, {key: current or {}}
    if ws is not None:
        base = ws / "data/pack-store"
        path = base / "bookkeeping.json"
        if path.exists():
            settings = json.loads(path.read_text(encoding="utf-8"))
        for path in (base / "bookkeeping/group-journal").glob("????-??.json"):
            if path.stem != key:
                books[path.stem] = json.loads(path.read_text(encoding="utf-8"))
    extra, frozen = {}, {}
    for item in settings.get("accounts", []):
        name = item.get("name")
        if not name or name in BUILTINS:
            continue
        start, end = item.get("from_year", 1), item.get("to_year", 9999)
        require(type(start) is int and type(end) is int and 1 <= start <= end <= 9999)
        if start <= year <= end:
            kind = item.get("type", "expense")
            require(name not in extra and kind in ("asset", "liability", "expense", "revenue", "equity"))
            extra[name] = dict(item, type=kind)
    for month, book in books.items():
        if month[:4] == key[:4]:
            for item in book.get("account_profile", []):
                require(frozen.setdefault(item["name"], item) == item)
    extra.update(frozen)
    profile = value.get("account_profile", [])
    if migrating:
        _migration_profile(key, current, books, settings, extra, profile)
    require(all(item in profile for item in (current or {}).get("account_profile", [])))
    require(all(extra.get(item["name"]) == item for item in profile))
    prior = rows(current) if current else {}
    for e in value["entries"]:
        if e["status"] == "ok" and active(e) and e != prior.get(e["id"]):
            require(all(e[k] in BUILTINS or e[k] in extra for k in ("dr", "cr")))
    books[key] = value
    # Apply explicit opening balances in place of carry-forward. Net reversals
    # on the same day before comparing the remaining start-up cost against zero.
    openings = {str(y): v.get("開業費", 0) for y, v in settings.get("opening", {}).items() if v}
    deltas = {}
    for book in books.values():
        for e in book.get("entries", []):
            if e["status"] == "ok" and active(e) and "開業費" in (e["dr"], e["cr"]):
                d = e["date"]
                deltas[d] = deltas.get(d, 0) + (e["amount"] if e["dr"] == "開業費" else -e["amount"])
    balance = 0
    for day in sorted(set(openings) | set(deltas)):
        balance = openings.get(day, balance) + deltas.get(day, 0)
        if balance < 0:
            raise PermissionError(day + " 開業費の残高を超えています")


def validate_settings(ws, current, value, reviewed):
    """Opening balances may only change from the screen, one year at a time, with a reason."""
    require(isinstance(value, dict))
    old, new = current or {}, value
    before, after = old.get("opening") or {}, new.get("opening") or {}
    past, events = old.get("opening_history") or [], new.get("opening_history") or []
    if before == after and past == events:
        return
    require(reviewed and isinstance(after, dict) and isinstance(events, list))
    require(len(events) == len(past) + 1 and events[:-1] == past)
    event = events[-1]
    year = event.get("year")
    require(isinstance(year, str) and re.fullmatch(r"[1-9][0-9]{3}", year) and event.get("by") == "screen")
    require(isinstance(event.get("reason"), str) and event["reason"].strip())
    amounts = after.get(year) or {}
    require(event.get("before") == (before.get(year) or {}) and event.get("after") == amounts != event["before"])
    require({k: v for k, v in before.items() if k != year} == {k: v for k, v in after.items() if k != year})
    names = BUILTINS | {a.get("name") for a in new.get("accounts") or []}
    journal = ws / "data/pack-store/bookkeeping/group-journal"
    for path in sorted(journal.glob("????-??.json")):
        book = json.loads(path.read_text(encoding="utf-8"))
        names |= {a["name"] for a in book.get("account_profile") or []}
        history = book.get("period_history") or []
        # A closed month carries this balance, so reopen it first.
        if path.stem[:4] >= year and history and history[-1]["action"] == "close":
            raise PermissionError(path.stem + " は締め済みです。解除してから期首残高を直してください")
    require(all(k in names and type(v) is int and abs(v) <= 9007199254740991 for k, v in amounts.items()))
    if redact_record(event) != event:
        raise PermissionError("理由に鍵やパスワードらしい文字列が含まれています。取り除いてから保存してください。")
    event.update(actor=getpass.getuser(), at=datetime.now(timezone.utc).isoformat())
    import journal_owner
    journal_owner.confirm(ws, f"DayShirube {year}年の期首残高を変更")


def review_seal(ws, value, reviewed):
    require(reviewed and isinstance(value, dict) and value.keys() <= {"token", "reason"})
    reason = value.get("reason") or ""
    if redact_record({"reason": reason}) != {"reason": reason}:
        raise PermissionError("理由に鍵やパスワードらしい文字列が含まれています。取り除いてから保存してください。")
    import journal_owner
    import journal_seal
    journal_owner.confirm(ws, "DayShirube 帳簿の点検の結果を記録")
    return journal_seal.accept(ws, value.get("token"), reason)


def check_period(current, value, reviewed):
    old = current or {"entries": []}
    history = old.get("period_history", [])
    events = value.get("period_history", [])
    closed = bool(history and history[-1]["action"] == "close")
    if events == history:
        require(not closed or old == value)
        return
    require(reviewed and isinstance(events, list) and len(events) == len(history) + 1 and events[:-1] == history)
    require({k:v for k,v in old.items() if k != "period_history"} ==
            {k:v for k,v in value.items() if k != "period_history"})
    event = events[-1]
    action = "reopen" if closed else "close"
    require(event.get("action") == action and event.get("by") == "screen")
    require(isinstance(event.get("reason"), str) and event["reason"].strip())
    require(closed or not any(e["status"] == "pending" for e in value["entries"]))
    event.update(actor=getpass.getuser(), at=datetime.now(timezone.utc).isoformat())


def valid_tax(row):
    # Validate independently of the workspace pack. The date is already canonical.
    code, day = row.get("tax"), row["date"]
    if code in ("exempt", "non_taxable", "zero", "out"):
        return True
    if code in ("buy10_partial", "buy8_partial"):
        return ("2023-10-01" <= day < "2031-10-01" and
                isinstance(row.get("partner"), str) and bool(row["partner"].strip()))
    return day >= "2019-10-01" and code in ("sale10", "sale8", "buy10", "buy8", "buy10_none", "buy8_none")


def _check(key, current, value, reviewed):
    require(re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])",key) and value.get("month", key)==key)
    check_period(current, value, reviewed)
    before = rows(current) if current is not None else {}
    after = rows(value)
    require(before.keys() <= after.keys())
    groups, external = {}, set()
    actor = getpass.getuser()
    for ident, e in after.items():
        old = before.get(ident)
        state = e["status"]
        require(state in ("ok","pending","void"))
        if active(e) and e.get("ext"):
            require(e["ext"] not in external)
            external.add(e["ext"])
        if active(e) and e.get("voucher"):
            groups.setdefault(e["voucher"], []).append(e)
        if old == e:
            continue
        if redact_record(e) != e:
            raise PermissionError("仕訳に鍵やパスワードらしい文字列が含まれています。取り除いてから保存してください。")
        require(date.fromisoformat(e["date"]).isoformat()==e["date"] and e["date"][:7]==key)
        require(type(e["amount"]) is int and 0 < e["amount"] <= 9007199254740991 and
                e["dr"] and e["cr"] and e["dr"] != e["cr"])
        require(not old or active(old))
        history = e.get("history") or []
        previous = old.get("history", []) if old else []
        require(history[:-1] == previous and history)
        event = history[-1]
        if state == "pending":
            require(not old or old["status"] == "pending")
            require(not e.get("reversed_by") and not e.get("reverses"))
            continue
        require(reviewed and event.get("by") == "screen" and event.get("at"))
        event["actor"] = actor
        reason = str(event.get("reason") or "").strip()
        if old and old["status"] == "ok":
            immutable = set(old) | set(e)
            for field in immutable - {"history","receipt_skip","moved_to","reversed_by"}:
                require(old.get(field)==e.get(field))
            require(reason)
            if not e.get("reversed_by"):
                require(e.get("receipt_skip") and not e.get("moved_to"))
                continue
            rev = after[e["reversed_by"]]
            require(rev["id"] not in before and rev.get("reverses")==ident)
            if e.get("moved_to"):
                require(e["moved_to"] not in before and after[e["moved_to"]].get("corrects")==ident)
            require(event["before"]=={k:v for k,v in old.items() if k!="history"})
            continue
        if not old:
            require(state=="ok" and reason)
            src = before[e.get("reverses") or e["corrects"]]
            require(src["status"]=="ok" and active(src))
            field = "reversed_by" if e.get("reverses") else "moved_to"
            require(after[src["id"]].get(field)==ident)
            require(event["before"]=={k:v for k,v in src.items() if k!="history"})
            if field=="reversed_by":
                require((e["dr"],e["cr"])==(src["cr"],src["dr"]))
                require(all(e.get(k)==src.get(k) for k in ("date","amount","tax","voucher","part","parts")))
                continue
            old = src
        require(not e.get("reverses") and not e.get("reversed_by"))
        require(all(e.get(k)==old.get(k) for k in ("ext","voucher","part","parts","source")))
        if state=="ok":
            require(valid_tax(e))
            for other in after.values():
                if (other is e or not active(other) or (e.get("voucher") and other.get("voucher")==e["voucher"])
                        or (e["date"],e["amount"])!=(other["date"],other["amount"])):
                    continue
                if (e["dr"]==other["dr"] or e["cr"]==other["cr"] or e.get("source")!=other.get("source")
                        or (e.get("partner") and e["partner"]==other.get("partner"))):
                    require(reason)
    for group in groups.values():
        require(all(e["parts"]==len(group) for e in group))
        require(sorted(e["part"] for e in group)==list(range(1,len(group)+1)))
        require(len({(e["status"],e["date"]) for e in group})==1)
        require(sum(e["amount"] for e in group)<=9007199254740991)
