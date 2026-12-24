"""Day-ahead prices of the nine areas for "電気の地図", from JEPX. The source has to be named wherever they are shown.

Records (group "price"): "2026-12" and so on hold {day: 48 half hours of [nine areas, system price]}, "months" lists them.
"""
import csv
import datetime as dt
import io

import common

SOURCE = "https://www.jepx.jp/market/excel/spot_{}.csv"   # one file per fiscal year
AREAS = "北海道 東北 東京 中部 北陸 関西 中国 四国 九州".split()
KEEP = 13   # months, so that the same month of last year can be compared


def read(body):
    rows = csv.reader(io.StringIO(body.decode("cp932")))
    header = next(rows)
    cols = [header.index(f"エリアプライス{a}(円/kWh)") for a in AREAS] + [header.index("システムプライス(円/kWh)")]
    days = {}
    for row in rows:
        if row and all(row[i] for i in cols):
            days.setdefault(row[0].replace("/", "-"), {})[int(row[1]) - 1] = [float(row[i]) for i in cols]
    return {day: [slots[i] for i in range(48)] for day, slots in days.items() if set(slots) == set(range(48))}


def main():
    today = dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).date()
    year = today.year - (today.month < 4)
    days = {}
    for y in (year - 1, year):
        days.update(read(common.get(SOURCE.format(y), f"spot-{y}.csv")))
    months = {}
    for day in sorted(days):
        months.setdefault(day[:7], {})[day] = days[day]
    kept = sorted(months)[-KEEP:]
    for month in kept:
        common.save("price", month, {"v": 1, "days": months[month]})
    common.save("price", "months", {"v": 1, "fetched": today.isoformat(), "months": kept, "last": max(days)})
