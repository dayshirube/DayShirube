"""Build the yearly energy flow of Japan for the "エネルギーの流れ" page.

Source: the General Energy Statistics (総合エネルギー統計) on e-Stat, one workbook per fiscal year since 1990. The main table (本表)
splits renewables into solar power, solar heat, wind, biomass and the rest; the newest year first comes out as a simple table (簡易表) without that split.
Record (group "balance"): "flows" holds "links" ([from, to] pairs) and, per fiscal year, the amount of every link in PJ.
"""
import datetime
import html
import re

import common
import town

SITE = "https://www.e-stat.go.jp"
LIST = "/stat-search/files?page=1&toukei=00551010&tstat=000001024835&cycle=7&tclass1=000001024837&layout=datalist&tclass2val=0"
# Headings of the table that make up each fuel.
FUELS = {"nuclear": ["原子力発電"], "hydro": ["水力発電"], "renew": ["再生可能"], "solar": ["太陽光"], "sunheat": ["太陽熱"], "wind": ["風力"], "bio": ["バイオマス"], "geo": ["地熱など"],
         "waste": ["未活用"], "coal": ["石炭", "石炭製品"], "gas": ["天然ガス", "都市ガス"], "oil": ["原油", "石油製品"]}
CARRIERS = {**FUELS, "power": ["電力"], "heat": ["熱"]}
PARTS = {"太陽光": "太陽光発電", "太陽熱": "太陽熱利用", "風力": "風力発電", "バイオマス": "バイオマスエネルギー"}   # only in the main table
SLACK = 20   # PJ, about 0.1% of the supply
# Coal, gas and oil reach the user as products: coke, town gas, petrol and so on.
FINISHED = {"coal": "fcoal", "gas": "fgas", "oil": "foil"}
# Our mark: the mark in the simple table, in the main table, and the name both use.
ROWS = {"supply": ("#01", "#100000", "一次エネルギー供給"), "inland": ("#02", "#110000", "国内産出"), "town": ("#11", "#230000", "ガス製造"),
        "utility": ("#12", "#240000", "事業用発電"), "own": ("#13", "#250000", "自家用発電"), "steam": ("#14", "#260000", "自家用蒸気発生"),
        "stock": ("#17", "#350000", "転換・消費在庫変動"), "final": ("#19", "#500000", "最終エネルギー消費"), "farm": ("#21", "#610000", "農林水産鉱建設業"),
        "making": ("#22", "#620000", "製造業"), "office": ("#32", "#650000", "業務他"), "home": ("#33", "#700000", "家庭"),
        "move": ("#34", "#800000", "運輸"), "raw": ("#37", "#950000", "非エネルギー利用")}
USES = {"factory": ("farm", "making"), "office": ("office",), "home": ("home",), "move": ("move",)}
HEADS = {"石炭": "石炭", "石炭製品": "石炭製品", "原油": "原油", "石油製品": "石油製品", "天然ガス": "天然ガス", "都市ガス": "都市ガス",
         "再生可能": "再生可能エネルギー(水力を除く)", "水力発電": "水力発電（揚水除く）", "未活用": "未活用エネルギー", "原子力発電": "原子力発電",
         "電力": "電力", "熱": "熱", "合計": "合計", "非エネルギー": "非エネルギー利用"}


def fetch(path, name):
    """One file at a time with a pause in between; the site answers 503 when asked too often."""
    return common.get(SITE + path, name, pause=3, waits=(45,) * 5, limit=20_000_000)


def read(page, label):
    """The main table of a year, or the simple one. Titles are sometimes swapped on the site, so the content decides."""
    offers = [a for a in re.findall(r"<article.*?</article>", page, re.S) if "file-download" in a]
    offers.sort(key=lambda a: ("詳細表" in a) * 2 + ("簡易表" in a))
    for i, offer in enumerate(offers):
        link = html.unescape(re.search(r'href="([^"]*file-download[^"]*)"', offer)[1])
        found = table(fetch(link, f"{label}-{i}.xlsx"))
        if found and str(found[0]) == label:
            return found[1], re.search(r"公開（更新）日.*?(\d{4}-\d\d-\d\d)", offer, re.S)[1]
    raise ValueError(f"{label}: no table")


def table(body):
    """(year, {row: {heading: PJ}}) of the energy sheet, found by its headings; None for the detailed table."""
    ((title, rows),) = town.sheets(body, lambda name: "本表" in name).items()
    if "詳細" in title:
        return None
    main, by_number = "簡易" not in title, dict(rows)
    year = int(re.search(r"\d{4}", by_number[1]["A"])[0])
    columns = {}
    for key, name in HEADS.items():
        columns[key] = next(c for c, text in by_number[3].items() if text.strip() == name)
    if main:
        for key, name in PARTS.items():
            columns[key] = next(c for row in (5, 7) for c, text in by_number[row].items() if text.strip() == name)
    if any(by_number[14][c].strip() != "TJ" for c in columns.values()):
        raise ValueError(f"{year}: unexpected units")
    marks = {}
    for _, cells in rows:
        marks.setdefault(cells.get("A", "").strip(), cells)
    found = {}
    for key, (*ids, name) in ROWS.items():
        cells = marks[ids[main]]
        if not cells["D"].strip().startswith(name):
            raise ValueError(f"{year}: row {ids[main]} is {cells['D']}")
        found[key] = {k: town.number(cells.get(c)) / 1000 for k, c in columns.items()}
        if main:
            found[key]["地熱など"] = found[key]["再生可能"] - sum(found[key][k] for k in PARTS)
    return year, found


def flows(year, t):
    """Every link of the diagram in PJ. What enters a node also leaves it; losses are the difference."""
    split = "地熱など" in t["supply"]
    fuels = [f for f in FUELS if (f != "renew" if split else f not in ("solar", "sunheat", "wind", "bio", "geo"))]
    carriers = [*fuels, "power", "heat"]
    amount = lambda mark, carrier: sum(t[mark][c] for c in CARRIERS[carrier])
    links, short = {}, 0.0

    def add(a, b, value, spare=0.0):
        nonlocal short
        if b == "making" and -SLACK - spare < value < 0:   # more was used than supplied: stock from the year before, or the statistical error
            short -= value
        elif value < -.5:
            raise ValueError(f"{year}: {a} -> {b} is {value:.1f} PJ")
        links[a, b] = max(0.0, value)

    crossed = {fuel: -amount("town", fuel) for fuel in ("coal", "oil")}   # town gas made from oil and coal gas
    for fuel, value in crossed.items():
        add(fuel, "fgas", value)
    for fuel in fuels:
        supply, home = amount("supply", fuel), amount("inland", fuel)
        add("import", fuel, supply - home)   # after exports and stock changes
        add("inland", fuel, home)
        plant, boiler = -amount("utility", fuel) - amount("own", fuel), -amount("steam", fuel)
        add(fuel, "plant", plant)
        add(fuel, "boiler", boiler)
        final = amount("final", fuel)
        if fuel in FINISHED:
            final -= sum(crossed.values()) if fuel == "gas" else 0
            add(fuel, FINISHED[fuel], final)
        add(fuel, "making", supply - plant - boiler - final - crossed.get(fuel, 0), max(0.0, amount("stock", fuel)))
    made, steam = amount("utility", "power") + amount("own", "power"), amount("steam", "heat")
    add("plant", "power", made)
    add("plant", "lost", sum(links[f, "plant"] for f in fuels) - made)
    add("boiler", "heat", steam)
    add("boiler", "lost", sum(links[f, "boiler"] for f in fuels) - steam)
    add("power", "making", made - amount("final", "power"))
    add("heat", "making", steam - amount("final", "heat"))
    for carrier in carriers:
        raw = {use: 0.0 for use in USES}
        if carrier == "oil":   # raw materials outside manufacturing are asphalt and lubricants, which are oil products
            raw = {"factory": t["farm"]["非エネルギー"], "office": t["office"]["非エネルギー"], "home": t["home"]["非エネルギー"], "move": t["move"]["非エネルギー"]}
        total_raw = amount("raw", carrier)
        raw["factory"] += total_raw - sum(raw.values())
        for use, marks in USES.items():
            add(FINISHED.get(carrier, carrier), use, sum(amount(m, carrier) for m in marks) - raw[use])
        add(FINISHED.get(carrier, carrier), "material", total_raw)

    supply, final = t["supply"]["合計"], t["final"]["合計"]
    into = lambda node: sum(v for (_, b), v in links.items() if b == node)
    out = lambda node: sum(v for (a, _), v in links.items() if a == node)
    checks = {"supply": (out("import") + out("inland"), supply), "inland": (out("inland"), t["inland"]["合計"]),
              "final": (sum(map(into, [*USES, "material"])), final), "loss": (into("lost") + into("making"), supply - final),
              "home": (into("home"), t["home"]["合計"] - t["home"]["非エネルギー"]), "move": (into("move"), t["move"]["合計"] - t["move"]["非エネルギー"]),
              **{node: (into(node), out(node)) for node in [*carriers, *FINISHED.values(), "plant", "boiler"]}}
    for name, (a, b) in checks.items():
        if abs(a - b) > 1 + short:
            raise ValueError(f"{year}: {name} does not add up, {a:.1f} and {b:.1f} PJ")
    if short > .5:
        print(f"{year}: {short:.0f} PJ more used than supplied")
    return links


def main():
    pages = sorted({html.unescape(a) for a in re.findall(r'href="([^"]*year=[^"]*)"', fetch(LIST, "list.html").decode())})
    years, latest = {}, ""
    for page in pages:
        label = re.search(r"year=(\d{4})", page)[1]
        rows, published = read(fetch(page, label + ".html").decode(), label)
        years[label], latest = flows(label, rows), max(latest, published)
    if len(years) < 36:
        raise ValueError(f"only {len(years)} years")
    links = list(dict.fromkeys(k for flow in years.values() for k, v in flow.items() if v >= .05))
    common.save("balance", "flows", {"v": 1, "fetched": datetime.date.today().isoformat(), "published": latest,
                                     "links": links, "years": {y: [round(flow.get(k, 0), 1) for k in links] for y, flow in years.items()}})
