"""Effective years are inclusive. The first use fixes a custom account for that year."""
import json


def load(settings, journal):
    profiles = settings["_profiles"] = {}
    for path in sorted(journal.glob("*.json")):
        rec = json.loads(path.read_text(encoding="utf-8"))
        year = profiles.setdefault(path.stem[:4], {})
        for item in rec.get("account_profile", []):
            if year.setdefault(item["name"],item) != item:
                raise SystemExit("Conflicting journal account profiles: "+path.stem)
    return settings


def select(s, year, defaults):
    year = int(year)
    configured = {}
    for item in s.get("accounts", []):
        name = item.get("name")
        if not name or name in defaults:
            continue
        start, end = item.get("from_year",1), item.get("to_year",9999)
        if type(start) is not int or type(end) is not int or not 1 <= start <= end <= 9999:
            raise SystemExit("Invalid account years: "+name)
        if not start <= year <= end:
            continue
        kind = item.get("type","expense")
        if name in configured or kind not in {"asset","liability","equity","expense","revenue"}:
            raise SystemExit("Overlapping or invalid account: "+name)
        configured[name] = {**item,"type":kind}
    configured.update(s.get("_profiles",{}).get(str(year),{}))
    return configured


def freeze(s, key, record, defaults, opening):
    names = {row[side] for row in record["entries"] for side in ("dr","cr")}
    names.update(opening)
    names.update(item["name"] for item in record.get("account_profile", []))
    profile = select(s,key[:4],defaults)
    if names & profile.keys():
        record["account_profile"] = [profile[n] for n in sorted(names & profile.keys())]


def boundaries(s, year, following):
    keys = {following, year + 1}
    for item in s.get("accounts", []):
        keys.update((item.get("from_year", 1), item.get("to_year", 9999) + 1))
    for y in s.get("_profiles", {}):
        keys.update((int(y), int(y) + 1))
    return sorted(y for y in keys if year < y <= following)


def require_carry(opening, current, target, year):
    for name, amount in opening.items():
        if amount and (name not in target or target[name] != current.get(name)):
            raise SystemExit(f"{year}年に{name}の残高{amount}円を繰り越せません。従来の科目種別を維持するか、前年末までに振替を確認してください")
