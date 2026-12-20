"""Stop a year-end adjustment from being booked twice when a rerun settles on another amount."""
import re

YEARLY = {"開業費償却", "減価償却費"}
DEFERRED = {"前払金", "前受金"}
CASH = {"現金", "普通預金", "Stripe残高"}


def is_adjustment(entry, accounts):
    """Amortisation in any month; on 31 December also deferrals and private-use transfers."""
    sides = {entry.get("dr"), entry.get("cr")}
    if sides & YEARLY:
        return True
    if not str(entry.get("date")).endswith("-12-31") or sides & CASH:
        return False
    return bool(sides & DEFERRED) or ("事業主貸" in sides and any(accounts.get(n) == "expense" for n in sides))


def clash(entry, known, accounts):
    """Return the posting that this one, given without an external ID, would repeat."""
    if entry.get("ext") or not is_adjustment(entry, accounts):
        return None
    return next((x for x in known if x["date"][:4] == entry["date"][:4] and (x["dr"], x["cr"]) == (entry["dr"], entry["cr"])
                 and is_adjustment(x, accounts)), None)


def suspect(entry, known, accounts, norm):
    """Worth a look, but ordinary purchases on 31 December can share the same shape."""
    def accrued(x):
        return (str(x.get("date")).endswith("-12-31") and
                ((accounts.get(x["dr"]) == "expense" and x["cr"] in ("未払金", "買掛金")) or
                 (x["dr"] == "売掛金" and accounts.get(x["cr"]) == "revenue")))
    adjustment = is_adjustment(entry, accounts)
    if not adjustment and not accrued(entry):
        return False
    return any(not (x.get("ext") and entry.get("ext")) and x["date"] == entry["date"] and
               (x["dr"], x["cr"]) == (entry["dr"], entry["cr"]) and
               (adjustment or norm(x.get("partner") or "") == norm(entry.get("partner") or "")) for x in known)


def message(entry, prior):
    number = re.sub(r"(?<=\d)(?=(\d{3})+$)", ",", str(prior["amount"]))
    return (f"{entry['date'][:4]}年の {entry['dr']}／{entry['cr']} は計上済みです（{prior.get('id', '同じ入力内')}・{number}円）。"
            "金額を直すなら画面で取り消してから、別の整理なら固有の ext を付けて追加してください")
