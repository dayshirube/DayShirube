"""Japan's public holidays by the law's rules (2007-2099), so that nobody has to list them in the profile.

The calendar works them out the same way in app/js/core/date-menu.js, which also runs in pack frames where no
workspace data is available. Change both together; tests/test_public_holidays.py compares them.
"""
from __future__ import annotations

import datetime as dt
from functools import lru_cache

FIRST, LAST = 2007, 2099   # today's set of holidays began in 2007
DAY = dt.timedelta(days=1)


@lru_cache(maxsize=None)
def _japan(year: int) -> dict[dt.date, str]:
    if not FIRST <= year <= LAST:
        return {}
    out: dict[dt.date, str] = {}

    def put(month: int, day: int, name: str) -> None:
        out[dt.date(year, month, day)] = name

    def monday(month: int, nth: int) -> int:
        return 1 + -dt.date(year, month, 1).weekday() % 7 + (nth - 1) * 7

    def equinox(base: float) -> int:
        return int(base + 0.242194 * (year - 1980) - (year - 1980) // 4)

    put(1, 1, "元日")
    put(1, monday(1, 2), "成人の日")
    put(2, 11, "建国記念の日")
    if year >= 2020:
        put(2, 23, "天皇誕生日")
    elif year <= 2018:
        put(12, 23, "天皇誕生日")
    put(3, equinox(20.8431), "春分の日")
    put(4, 29, "昭和の日")
    put(5, 3, "憲法記念日")
    put(5, 4, "みどりの日")
    put(5, 5, "こどもの日")
    # The Tokyo Olympics moved three days in 2020 and 2021
    marine, mountain, sports = {2020: (23, 10, 24), 2021: (22, 8, 23)}.get(year, (monday(7, 3), 11, 0))
    put(7, marine, "海の日")
    if year >= 2016:
        put(8, mountain, "山の日")
    if sports:
        put(7, sports, "スポーツの日")
    else:
        put(10, monday(10, 2), "スポーツの日" if year >= 2020 else "体育の日")
    put(9, monday(9, 3), "敬老の日")
    put(9, equinox(23.2488), "秋分の日")
    put(11, 3, "文化の日")
    put(11, 23, "勤労感謝の日")
    if year == 2019:
        put(5, 1, "天皇の即位の日")
        put(10, 22, "即位礼正殿の儀")
    named = sorted(out)
    for day in named:   # a day between two holidays
        if day + 2 * DAY in out and day + DAY not in out:
            out[day + DAY] = "国民の休日"
    for day in named:   # on a Sunday: the next day that is not a holiday
        if day.weekday() == 6:
            following = day + DAY
            while following in out:
                following += DAY
            out[following] = "振替休日"
    return out


def name(day: dt.date) -> str:
    return _japan(day.year).get(day, "")


@lru_cache(maxsize=None)
def days(first: int = FIRST, last: int = LAST) -> frozenset[dt.date]:
    return frozenset(day for year in range(first, last + 1) for day in _japan(year))


def enabled(profile: dict, language: str) -> bool:
    """`public_holidays` in the profile. Until it is set, they count when the app is shown in Japanese."""
    value = (profile or {}).get("public_holidays")
    return value if isinstance(value, bool) else language == "ja"
