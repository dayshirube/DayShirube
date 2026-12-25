"""Build the municipality data for the "町のエネルギー" page.

Records (group "town"): "towns" holds the latest renewable capacity, households, power use and potential per municipality,
"history" the yearly capacity, "plants-wind", "plants-other" and "plants-solar" the wind, biomass, hydro, geothermal and large solar plants. With --map it also
rewrites townmap.js (municipality outlines).
"""
import collections
import csv
import datetime
import html
import io
import json
import math
import pathlib
import re
import sys
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import ThreadPoolExecutor

import common
from common import get

FIT = "https://www.fit-portal.go.jp"
KARTE = "https://policies.env.go.jp/policy/roadmap/local_keikaku/kuiki/files/tool/karte/xlsx/{:02d}.xlsx"
HOMES = "https://www.soumu.go.jp/main_sosiki/jichi_gyousei/daityo/jinkou_jinkoudoutai-setaisuu.html"
PLACES = "https://raw.githubusercontent.com/geolonia/japanese-addresses/master/data/latest.csv"
SHAPES = "https://raw.githubusercontent.com/smartnews-smri/japan-topography/main/data/municipality/topojson/s0010/N03-21_210101_designated_city.json"
PREFS = ("北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 "
         "山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 "
         "香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県").split()
RENAMED = {"兵庫県篠山市": "兵庫県丹波篠山市", "福岡県筑紫郡那珂川町": "福岡県那珂川市"}
NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
KINDS = {"陸上風力": 0, "洋上風力": 1, "バイオマス": 2, "水力": 3, "地熱": 4, "太陽光": 5}
SMALLEST = {0: 20, 1: 0, 2: 0, 3: 0, 4: 0, 5: 10_000}   # kW; smaller plants only count in the municipality totals
COMPANY = re.compile("会社|㈱|\\(同\\)|組合|法人|公社|企業|大学|財団|機構|協会|国土交通|農林水産|省$|局$|庁$|[都道府県市区町村]$|電力|LLC|Ltd|ＬＬＣ")


def sheets(body, wanted):
    """Rows of the first sheet whose name the test accepts, as {column letters: text} with the row number."""
    book = zipfile.ZipFile(io.BytesIO(body))
    texts = []
    if "xl/sharedStrings.xml" in book.namelist():
        for item in ET.fromstring(book.read("xl/sharedStrings.xml")):
            texts.append("".join(t.text or "" for path in ("t", "r/t") for t in item.findall("/".join(NS + p for p in path.split("/")))))
    links = {r.get("Id"): r.get("Target") for r in ET.fromstring(book.read("xl/_rels/workbook.xml.rels"))}
    found = {}
    for sheet in ET.fromstring(book.read("xl/workbook.xml")).iter(NS + "sheet"):
        if not wanted(sheet.get("name")):
            continue
        target = links[sheet.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")]
        rows = []
        for row in ET.fromstring(book.read("xl/" + target.lstrip("/").removeprefix("xl/"))).iter(NS + "row"):
            cells = {}
            for cell in row.iter(NS + "c"):
                value, kind = cell.find(NS + "v"), cell.get("t")
                if kind == "inlineStr":
                    cells[re.match("[A-Z]+", cell.get("r"))[0]] = "".join(t.text or "" for t in cell.iter(NS + "t"))
                elif value is not None:
                    cells[re.match("[A-Z]+", cell.get("r"))[0]] = texts[int(value.text)] if kind == "s" else value.text
            rows.append((int(row.get("r")), cells))
        found[sheet.get("name")] = rows
    return found


def number(text):
    try:
        return float(text)
    except (TypeError, ValueError):
        return 0.0


def households():
    """{code: [prefecture, name, households]} for every municipality, from the resident register."""
    page = get(HOMES, "homes.html")
    page = page.decode("cp932" if b"shift_jis" in page[:3000].lower() else "utf-8", "replace")
    link = next(a for a, b in re.findall(r'<a[^>]*href="([^"]*\.xlsx)"[^>]*>(.*?)</a>', page, re.S)
                if "【総計】" in b and "世帯数" in b and "市区町村別" in b)
    rows = next(iter(sheets(get("https://www.soumu.go.jp" + link, "homes.xlsx"), lambda n: True).values()))
    towns = {}
    for _, row in rows:
        code, name = row.get("A", ""), row.get("C", "-").strip()
        if re.fullmatch(r"\d{6}", code) and name != "-":
            towns[code[:5]] = [row["B"], re.sub(r"^.{1,6}?(郡|三宅島|八丈島)(?=.+[町村]$)", "", name), int(number(row.get("G")))]
    # Leaves out the sums per county, the wards of designated cities (FIT figures come per city) and empty villages.
    return {c: t for c, t in towns.items() if t[2] and (re.search("[市町村]$", t[1]) or (t[1].endswith("区") and t[0] == "東京都"))}


def finder(towns):
    """Turn "秋田県山本郡三種町…" into (code, rest of the address)."""
    known = collections.defaultdict(list)
    for code, (pref, name, _) in towns.items():
        known[pref].append((name, code))
    for names in known.values():
        names.sort(key=lambda item: -len(item[0]))

    def find(address):
        address = unicodedata.normalize("NFKC", address or "").replace(" ", "").replace("\u3000", "")
        for old, new in RENAMED.items():
            address = address.replace(old, new)
        pref = next((p for p in PREFS if address.startswith(p)), None)
        if not pref:
            return None, address
        rest = address[len(pref):]
        for name, code in known[pref]:
            if rest.startswith(name):
                return code, rest[len(name):]
        for county in re.finditer("郡|島", rest[:8]):
            for name, code in known[pref]:
                if rest[county.end():].startswith(name):
                    return code, rest[county.end() + len(name):]
        return None, address
    return find


def columns(rows):
    """Where the figures are, by the headings (the two kinds of tables and the years differ)."""
    head = {n: r for n, r in rows if n in (3, 4)}
    order = sorted({c for _, r in rows if _ >= 6 for c in r}, key=lambda c: (len(c), c))
    groups, sizes, group, size = {}, {}, "", ""
    for col in order:
        group, size = head[3].get(col, group), head[4].get(col, size)
        groups[col], sizes[col] = group, size
        if col in head[3]:
            size = sizes[col] = head[4].get(col, "")
    sub = next(r for n, r in rows if n == 5)
    result = {}
    for col in order[1:]:
        g, s, part = groups[col], sizes[col], sub.get(col, "")
        if g.startswith("合計"):
            continue
        if part.startswith("うち洋上"):
            result[col] = "offshore"
        elif part.startswith("うち"):
            continue
        elif g.startswith("太陽光"):
            result[col] = "home" if s.startswith("10kW未満") else "solar"
        elif g.startswith("風力"):
            result[col] = "wind"
        elif g.startswith("水力"):
            result[col] = "hydro"
        elif g.startswith("地熱"):
            result[col] = "geo"
        elif g.startswith("バイオマス") and "考慮なし" not in g:
            result[col] = "bio"
    return result


def table(body, find):
    """{code: {source: kW, "homes": count}} from one "B" workbook: newly certified and moved from the older scheme."""
    total = collections.defaultdict(lambda: collections.defaultdict(float))
    lost = collections.Counter()
    for name, rows in sheets(body, lambda n: "①" in n or "②" in n).items():
        where = columns(rows)
        if set(where.values()) != {"home", "solar", "wind", "offshore", "hydro", "geo", "bio"}:
            raise ValueError(f"Unknown columns in {name}: {set(where.values())}")
        for line, row in rows:
            place = row.get("A", "")
            if line < 6 or not place or place == "合計":
                if place == "合計":
                    for col, key in where.items():
                        if "②" in name or key == "home":
                            total["sum"]["homes" if "①" in name else key] += number(row.get(col))
                continue
            code, _ = find(place)
            if not code:
                lost[place] += 1
                code = "none"
            for col, key in where.items():
                if "②" in name:
                    total[code][key] += number(row.get(col))
                elif key == "home":
                    total[code]["homes"] += number(row.get(col))
    strange = [p for p in lost if "不明" not in p]
    if strange:
        print("Unknown places", strange[:20])
    for key, value in total["sum"].items():
        parts = sum(v[key] for c, v in total.items() if c != "sum")
        if abs(parts - value) > max(5, value * 1e-4):
            print("Does not add up", key, round(value), round(parts))
    return total


def karte(pref):
    """{code: [solar, wind, hydro, geothermal potential, power use]} in MWh a year for one prefecture."""
    rows = next(iter(sheets(get(KARTE.format(pref), f"karte-{pref:02d}.xlsx"), lambda n: n == "再エネ比較シート").values()))
    start = next(n for n, r in rows if n > 60 and r.get("BD", "").startswith("該当地域名"))
    return {r["BC"]: [number(r.get(c)) for c in ("BE", "BF", "BG", "BH", "BJ")]
            for n, r in rows if n > start and re.fullmatch(r"\d{5}", r.get("BC", ""))}


def listed(job):
    """Plants of one prefecture as [operator, kind, kW, address, start]. Names of people, phones and offices are not read."""
    link, name = job
    rows = sheets(get(FIT + link, f"list-{name}.xlsx"), lambda n: n == "認定設備")["認定設備"]
    head = {re.sub(r"[ァ-ヶー]+$", "", v): c for c, v in rows[1][1].items()}
    owner, kind, power, place, start = (next(c for h, c in head.items() if h.startswith(w))
                                        for w in ("発電事業者名", "発電設備区分", "発電出力", "発電設備の所在地", "運転開始報告年月"))
    found, others = [], collections.Counter()
    for _, row in rows[3:]:
        group = KINDS.get(re.sub("（.*", "", row.get(kind, "")))
        watts = number(row.get(power))
        if group is None:
            others[row.get(kind)] += 1
        elif watts >= SMALLEST[group]:
            who = unicodedata.normalize("NFKC", row.get(owner, "")).replace("株式会社", "㈱").replace("合同会社", "(同)").strip()
            year = re.match(r"(\d{4})年", row.get(start, ""))
            found.append([who if COMPANY.search(who) else "", group, watts, row.get(place, ""), int(year[1]) if year else 0])
    return found, others


DIGITS = str.maketrans("0123456789", "〇一二三四五六七八九")


def plain(text):
    text = unicodedata.normalize("NFKC", text).replace("ケ", "ヶ").replace("が", "ヶ").replace("ガ", "ヶ").replace("之", "の").replace("ノ", "の")
    return re.sub(r"^(大字|字)", "", text)


def project(lon, lat, south=False):
    """Lambert conformal conic, 10000 wide. Okinawa and Amami move into the empty top left."""
    a, b, c = math.radians(33), math.radians(44), math.radians(137)
    t = lambda p: math.tan(math.pi / 4 + p / 2)
    n = math.log(math.cos(a) / math.cos(b)) / math.log(t(b) / t(a))
    f = math.cos(a) * t(a) ** n / n
    r, w = f / t(math.radians(lat)) ** n, n * (math.radians(lon) - c)
    x, y = r * math.sin(w), -(f / t(math.radians(38)) ** n - r * math.cos(w))
    x, y = 26000 * x + 4400, 26000 * y + 5300
    return (x + 2900, y - 7000) if south else (x, y)


def is_south(code):
    return code.startswith("47") or code in ("46222", "46304", "46523", "46524", "46525", "46527", "46529", "46530", "46531", "46532", "46533", "46534", "46535")


def located(plants, find, centres):
    """Put each plant at its district (大字), else in the middle of the municipality, and join the parts of one site."""
    places = collections.defaultdict(dict)
    for row in csv.DictReader(io.StringIO(get(PLACES, "places.csv").decode("utf-8"))):
        code, _ = find(row["都道府県名"] + row["市区町村名"])
        if code and row["緯度"]:
            ward = row["市区町村名"].split("市", 1)[1] if row["市区町村名"].endswith("区") and "市" in row["市区町村名"] else ""
            name = re.sub(r"[一二三四五六七八九十]+丁目$", "", row["大字町丁目名"])
            places[code].setdefault(plain(ward + name), (float(row["経度"]), float(row["緯度"]), name))
    joined, missed, rough = {}, 0, 0
    for who, kind, watts, address, year in plants:
        code, rest = find(address)
        if not code:
            missed += 1
            continue
        rest, best = plain(rest), None
        for size in range(min(len(rest), 16), 0, -1):
            best = places[code].get(rest[:size]) or places[code].get(plain(rest[:size]))
            if best:
                break
        if best:
            x, y = project(*best[:2], is_south(code))
        elif code in centres:
            x, y = centres[code]
            rough += 1
        else:
            missed += 1
            continue
        key = (who, kind, code, best[2] if best else "", bool(year))
        site = joined.setdefault(key, [who, kind, 0, round(x), round(y), code, year, best[2] if best else "", 0])
        site[2] += watts
        site[6] = min(site[6], year) if year else 0
        site[8] += 1
    print("Plants", len(plants), "sites", len(joined), "without a district", rough, "not placed", missed)
    return sorted(([w, k, round(p), *rest] for w, k, p, *rest in joined.values()), key=lambda s: -s[2])


def thin(points, limit):
    """Douglas-Peucker. Each border is simplified once, so neighbours still fit."""
    keep, stack = {0, len(points) - 1}, [(0, len(points) - 1)]
    while stack:
        i, j = stack.pop()
        (ax, ay), (bx, by) = points[i], points[j]
        length, far, at = math.hypot(bx - ax, by - ay), limit, None
        for k in range(i + 1, j):
            px, py = points[k]
            d = abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / length if length else math.hypot(px - ax, py - ay)
            if d > far:
                far, at = d, k
        if at:
            keep.add(at)
            stack += [(i, at), (at, j)]
    return [points[k] for k in sorted(keep)]


def outlines(towns):
    """{code: [label x, label y, path]}; borders © MLIT National Land Numerical Information, reduced by SmartNews."""
    topo = json.loads(get(SHAPES, "shapes.json"))
    (sx, sy), (tx, ty) = topo["transform"]["scale"], topo["transform"]["translate"]
    lines = []
    for arc in topo["arcs"]:
        x = y = 0
        line = []
        for dx, dy in arc:
            x, y = x + dx, y + dy
            line.append((x * sx + tx, y * sy + ty))
        lines.append(line)
    cache, result = {}, {}

    def arc(i, south):
        k = ~i if i < 0 else i
        if (k, south) not in cache:
            cache[k, south] = thin([project(*p, south) for p in lines[k]], 2.2)
        return cache[k, south][::-1] if i < 0 else cache[k, south]

    cities = {pref + name: code for code, (pref, name, _) in towns.items()}
    for shape in next(iter(topo["objects"].values()))["geometries"]:
        p = shape["properties"]
        code = p.get("N03_007")
        if code not in towns:
            code = cities.get((p.get("N03_001") or "") + (p.get("N03_003") or "")) or cities.get((p.get("N03_001") or "") + (p.get("N03_004") or ""))
        if not code:
            continue
        rings = []
        for part in ([shape["arcs"]] if shape["type"] == "Polygon" else shape["arcs"]):
            ring = [q for i in part[0] for q in arc(i, is_south(code))]
            ring = [(round(x), round(y)) for x, y in ring]
            area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:] + ring[:1])) / 2
            if ring and min(y for _, y in ring) > -400 and max(y for _, y in ring) < 10600:   # leaves out Ogasawara
                rings.append((abs(area), ring))
        if not rings:
            continue
        rings.sort(key=lambda r: -r[0])
        kept = result.setdefault(code, [0, 0, [], 0])
        for i, (area, ring) in enumerate(rings):
            if i and area < 60:
                continue
            if area > kept[3] or not kept[2]:
                double = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:] + ring[:1]))
                if double:
                    kept[0] = round(sum((a[0] + b[0]) * (a[0] * b[1] - b[0] * a[1]) for a, b in zip(ring, ring[1:] + ring[:1])) / (3 * double))
                    kept[1] = round(sum((a[1] + b[1]) * (a[0] * b[1] - b[0] * a[1]) for a, b in zip(ring, ring[1:] + ring[:1])) / (3 * double))
                else:
                    kept[0], kept[1] = ring[0]
                kept[3] = area
            path, last = "", None
            for q in ring:
                if q != last:
                    path += f"M{q[0]} {q[1]}l" if last is None else f"{q[0] - last[0]} {q[1] - last[1]} "
                    last = q
            kept[2].append(path.replace(" -", "-").strip() + "z")
    return {c: [x, y, "".join(d)] for c, (x, y, d, _) in result.items()}


def main():
    towns = households()
    find = finder(towns)
    print("Municipalities", len(towns))
    shapes = outlines(towns)
    print("Outlines", len(shapes), "without", [t[0] + t[1] for c, t in towns.items() if c not in shapes])
    if "--map" in sys.argv:
        body = ('"use strict";\n// Written by town.py --map. Municipality borders: MLIT National Land Numerical Information (N03, 2021), reduced by SmartNews Media Research Institute.\n'
                "// code: [name, label x, label y, outline]\nconst TOWNS=")
        body += json.dumps({c: [t[1], *shapes.get(c, [0, 0, ""])] for c, t in towns.items()}, separators=(",", ":"), ensure_ascii=False) + ";\n"
        pathlib.Path(__file__).parents[2].joinpath("townmap.js").write_text(body, encoding="utf-8")
        print("Saved townmap.js", len(body.encode()))

    page = html.unescape(get(FIT + "/PublicInfoSummary", "tables.html").decode("utf-8", "replace"))
    files = {}
    for link, text in re.findall(r'<a[^>]*href="([^"]*FileDownload[^"]*)"[^>]*>(.*?)</a>', page, re.S):
        text = unicodedata.normalize("NFKC", re.sub(r"<[^>]+>|\s+", "", text))
        when = re.match(r"B表.*?(\d{4})年(\d+)月末", text)
        if when:
            files.setdefault((int(when[1]), int(when[2])), link)
    latest = max(files)
    # The workbook of March 2018 and before has another format.
    dates = [d for d in sorted(files) if d[1] == 3 and d[0] >= 2019] + ([latest] if latest[1] != 3 else [])
    with ThreadPoolExecutor(3) as pool:
        bodies = list(pool.map(lambda d: get(files[d] if files[d].startswith("http") else FIT + files[d], f"table-{d[0]}{d[1]:02d}.xlsx"), dates))
    tables = [table(b, find) for b in bodies]
    use = {}
    for part in common.spread(karte, range(1, 48)):
        use.update(part)
    now = tables[-1]
    keys = ("homes", "home", "solar", "wind", "offshore", "hydro", "geo", "bio")
    rows = {}
    for code, (pref, name, homes) in towns.items():
        potential = use.get(code, [None] * 5)
        rows[code] = [homes, *(round(now[code][k]) for k in keys), *(None if v is None else round(v / 1000) for v in potential)]
    nation = [sum(t[2] for t in towns.values()), *(round(now["sum"][k]) for k in keys)]
    stamp = lambda d: f"{d[0]}-{d[1]:02d}"
    common.save("town", "towns", dict(v=1, date=stamp(latest), fetched=datetime.date.today().isoformat(), nation=nation, rows=rows))
    past = {}
    for code in towns:
        series = {}
        for letter, key in (("h", "homes"), ("s", "solar"), ("w", "wind"), ("b", "bio")):
            values = [round(t[code][key]) for t in tables]
            if any(values):
                series[letter] = values
        past[code] = series
    common.save("town", "history", dict(v=1, dates=[stamp(d) for d in dates],
                         nation={l: [round(t["sum"][k]) for t in tables] for l, k in (("h", "homes"), ("s", "solar"), ("w", "wind"), ("b", "bio"))}, rows=past))

    page = html.unescape(get(FIT + "/PublicInfo", "lists.html").decode("utf-8", "replace"))
    jobs = [(a, re.sub(r"<[^>]+>|\s+", "", b)) for a, b in re.findall(r'<a[^>]*href="([^"]*FileDownload[^"]*)"[^>]*>(.*?)</a>', page, re.S)]
    jobs = [j for j in jobs if j[1] in PREFS]
    if len(jobs) != 47:
        raise ValueError(f"Expected 47 plant lists, found {len(jobs)}")
    when = re.search(r"(\d{4})年(\d+)月(\d+)日\s*時点", unicodedata.normalize("NFKC", re.sub(r"<[^>]+>", "", page)))
    plants, others = [], collections.Counter()
    for found, rest in common.spread(listed, jobs):
        plants += found
        others += rest
    print("Other kinds", dict(others))
    sites = located(plants, find, {c: s[:2] for c, s in shapes.items()})
    for name, kinds in (("plants-wind", (0, 1)), ("plants-other", (2, 3, 4)), ("plants-solar", (5,))):
        common.save("town", name, dict(v=1, date=f"{when[1]}-{int(when[2]):02d}" if when else "", rows=[s for s in sites if s[1] in kinds]))
