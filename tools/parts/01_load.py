# tasks.py の一部: 読み込み・営業日・時間の計算。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations

# ---------- 読み込み ----------
def load_profile() -> dict:
    return yaml.safe_load((DATA / "profile.yaml").read_text(encoding="utf-8")) or {}


def load_people_doc() -> dict:
    f = DATA / "people.yaml"
    return (yaml.safe_load(f.read_text(encoding="utf-8")) or {}) if f.exists() else {}


def load_people() -> list[dict]:
    return load_people_doc().get("people") or []


def load_contacts() -> list[dict]:
    """Who you talked to (contacts.yaml). A broken file must not stop the screen."""
    import people_edit
    try:
        return people_edit.load_contacts(DATA)
    except (OSError, yaml.YAMLError):
        return []


def person_key(name: str) -> str:
    """'田中さん(開発)' → '田中さん'。括弧の補足を除いた名前で突き合わせる。"""
    return str(name).split("(")[0].split("（")[0].strip()


_PROJECT_CACHE: dict[str, tuple] = {}   # ファイル名 → (更新時刻, 大きさ, 読んだ中身)。1回の更新で何度も読むので、変わっていなければ読み直さない


def _load_project_file(p: Path) -> dict:
    st = p.stat()
    key = (st.st_mtime_ns, st.st_size)
    hit = _PROJECT_CACHE.get(str(p))
    if not hit or hit[0] != key:
        hit = (key, yaml.safe_load(p.read_text(encoding="utf-8")) or {})
        _PROJECT_CACHE[str(p)] = hit
    return copy.deepcopy(hit[1])   # 呼んだ側が書き換えても控えは変わらない


def load_projects() -> list[dict]:
    projects = []
    for p in sorted(PROJECTS.glob("*.yaml")):
        d = _load_project_file(p)
        d["_file"] = p.name
        d.setdefault("tasks", [])
        d["tasks"] = d["tasks"] or []
        projects.append(d)
    return projects


def to_date(v) -> dt.date | None:
    if v in (None, ""):
        return None
    if isinstance(v, dt.datetime):
        return v.date()
    if isinstance(v, dt.date):
        return v
    return dt.date.fromisoformat(str(v))


# ---------- 営業日計算 ----------
def public_holidays_on(profile: dict) -> bool:
    import public_holidays
    return public_holidays.enabled(profile, load_ui()["language"])


def holidays(profile: dict) -> set[dt.date]:
    """Days that are not workdays: the profile's own days off and, unless turned off, Japan's public holidays."""
    import public_holidays
    own = {to_date(h) for h in (profile.get("holidays") or [])}
    return own | public_holidays.days() if public_holidays_on(profile) else own


def is_workday(d: dt.date, hol: set[dt.date]) -> bool:
    return d.weekday() < 5 and d not in hol


def business_days_between(a: dt.date, b: dt.date, hol: set[dt.date]) -> int:
    """a から b までの営業日数（a 当日は含まず b を含む）。b < a なら負。"""
    if a == b:
        return 0
    sign = 1 if b > a else -1
    lo, hi = (a, b) if b > a else (b, a)
    n, d = 0, lo + dt.timedelta(days=1)
    while d <= hi:
        if is_workday(d, hol):
            n += 1
        d += dt.timedelta(days=1)
    return n * sign


# ---------- 時間計算 ----------
def hm(s: str) -> int:
    h, m = s.strip().split(":")
    return int(h) * 60 + int(m)


def fmt(m: int) -> str:
    return f"{m // 60:02d}:{m % 60:02d}"


def meetings_for(profile: dict, day: dt.date) -> list[dict]:
    """その日の固定会議（毎日・毎週・隔週）を開始時刻順で返す。"""
    wk = WEEKDAYS[day.weekday()]
    ms = []
    if day.weekday() < 5:
        ms += list(profile.get("every_weekday") or [])
    ms += list((profile.get("weekly_meetings") or {}).get(wk) or [])
    for b in profile.get("biweekly_meetings") or []:
        anchor = to_date(b["anchor"])
        if b.get("weekday", WEEKDAYS[anchor.weekday()]) == wk and (day - anchor).days % 14 == 0:
            ms.append(b)
    # 単発の予定（schedule_exceptions）も、その日の時間をふさぐものとして含める
    for x in profile.get("schedule_exceptions") or []:
        if str(x.get("date"))[:10] == day.isoformat() and x.get("time"):
            ms.append(x)
    return sorted(ms, key=lambda m: hm(m["time"].split("-")[0]))


def next_biweekly(profile: dict, day: dt.date) -> list[tuple[dt.date, dict]]:
    out = []
    for b in profile.get("biweekly_meetings") or []:
        anchor = to_date(b["anchor"])
        d = anchor + dt.timedelta(days=14 * max(0, -(-(day - anchor).days // 14)))
        out.append((d, b))
    return out


def free_blocks(profile: dict, busy: list[tuple[int, int]], day: dt.date | None = None) -> list[tuple[int, int]]:
    wh = profile.get("work_hours") or {"start": "09:00", "end": "17:30"}
    start, end = hm(wh["start"]), hm(wh["end"])
    lunch = profile.get("lunch")
    if day is not None:
        lunch = (profile.get("lunch_by_weekday") or {}).get(WEEKDAYS[day.weekday()], lunch)
    blocks = list(busy)
    if lunch:
        blocks.append((hm(lunch["start"]), hm(lunch["end"])))
    blocks.sort()
    free, cur = [], start
    for s, e in blocks:
        if s > cur:
            free.append((cur, min(s, end)))
        cur = max(cur, e)
    if cur < end:
        free.append((cur, end))
    return [(s, e) for s, e in free if e > s]
