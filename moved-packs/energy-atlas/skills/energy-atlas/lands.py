"""Build the energy flows of other countries for the "国を比べる" part of the "エネルギーの流れ" page.

Sources: the UN energy balances (one method for every country, Japan included), the World Bank for the population, and Ember for the
shares of hydro, wind and solar, which the UN table gives as one amount of electricity.
Records (group "balance"): "lands" lists the countries, "land-deu" and so on hold "links" and, per year, every link in PJ.
"""
import csv
import datetime
import io
import json

import common
import world

UN = "https://data.un.org/ws/rest/data/UNSD,DF_UNDATA_ENERGYBALANCE,1.0/{}...HSO?startPeriod=2000"
PEOPLE = "https://api.worldbank.org/v2/country/{}/indicator/SP.POP.TOTL?format=json&date=2000:2050&per_page=5000"
FORMAT = {"Accept": "application/vnd.sdmx.data+csv;version=1.0.0"}
LANDS = {"JPN": "392", "DEU": "276", "FRA": "251", "GBR": "826", "ITA": "382", "ESP": "724", "NLD": "528", "POL": "616", "DNK": "208", "SWE": "752",
         "NOR": "579", "FIN": "246", "ISL": "352", "CHE": "757", "USA": "840", "CAN": "124", "BRA": "076", "AUS": "036", "CHN": "156", "KOR": "410",
         "IND": "356", "IDN": "360", "VNM": "704", "THA": "764", "TUR": "792", "ZAF": "710", "SAU": "682"}
# Columns of the UN table that make up each fuel.
FUELS = {"nuclear": ["B06_NU"], "geo": ["B08_HT"], "bio": ["B05_BW"], "coal": ["B00_CL", "B01_CP"], "gas": ["B04_NG"], "oil": ["B02_PO", "B03_OP"]}
CARRIERS = {"power": ["B07_EL"], "heat": ["B08_HT"], "bio": FUELS["bio"], "fcoal": FUELS["coal"], "fgas": FUELS["gas"], "foil": FUELS["oil"]}
PLANTS = ("B11_08811", "B12_08821", "B13_08831")   # electricity, combined and heat plants
USES = {"factory": ("B26_121", "B48_1232"), "office": ("B49_1235", "B51_1234"), "home": ("B50_1231",), "move": ("B40_122",)}
BLAST, GASWORKS, BLEND = "B18_084", "B17_082", "B19_087"


def fetch(iso):
    return common.get(UN.format(LANDS[iso]), f"{iso}.csv", headers=FORMAT, pause=1, waits=(20, 40, 60), limit=20_000_000).decode()


def population():
    """{country: {year: people}} from the World Bank (CC BY 4.0)."""
    page, rows = json.loads(common.get(PEOPLE.format(";".join(LANDS)), "people.json"))
    if page["pages"] != 1:
        raise ValueError("the list of people was cut off")
    found = {}
    for row in rows:
        if row["value"]:
            found.setdefault(row["countryiso3code"], {})[int(row["date"])] = row["value"]
    return found


def balance(text):
    """{year: {(column, row): PJ}}"""
    years = {}
    for row in csv.DictReader(io.StringIO(text)):
        key = row["COMMODITY"], row["TRANSACTION"]
        cells = years.setdefault(row["TIME_PERIOD"], {})
        if key in cells:
            raise ValueError(f"{key} appears twice")
        cells[key] = float(row["OBS_VALUE"]) * 10 ** int(row["UNIT_MULT"]) / 1000
    return years


def flows(t, shares):
    """Links of one country and year in PJ, and how far they are off. `shares` splits water, wind and sun."""
    amount = lambda row, columns: sum(t.get((c, row), 0.0) for c in columns)
    links, off = {}, 0.0

    def add(a, b, value):
        nonlocal off
        if value < 0:   # only the rest of a balance can be negative; the source has statistical errors
            off += -value
        elif value:
            links[a, b] = links.get((a, b), 0.0) + value

    made, bought = amount("B01_01", ["B07_EL"]), amount("B07_GA", ["B07_EL"]) - amount("B01_01", ["B07_EL"])
    for name, part in shares.items():
        add("inland", name, made * part)
        add(name, "plant", made * part)
    add(*(("import", "power", bought) if bought > 0 else ("power", "export", -bought)))

    output = {"power": made, "heat": 0.0}
    crossed = {"coal": 0.0, "oil": 0.0, "bio": 0.0}
    for row in (GASWORKS, BLEND):   # gas made from other fuels
        for fuel in crossed:
            crossed[fuel] += max(0.0, -amount(row, FUELS[fuel]))
    for fuel, columns in FUELS.items():
        supply, home = amount("B07_GA", columns), amount("B01_01", columns)
        add("inland", fuel, home)
        add(*(("import", fuel, supply - home) if supply > home else (fuel, "export", home - supply)))
        burnt = 0.0
        for row in PLANTS:
            value = amount(row, columns)
            if fuel == "geo" and value > 0:   # the heat column holds both the hot springs used and the heat made
                output["heat"] += value
            else:
                burnt -= value
        add(fuel, "plant", burnt)
        if fuel == "geo":
            add("geo", "heat", supply - burnt)
            continue
        final = amount("B24_NA", columns)
        blast = max(0.0, -amount(BLAST, columns)) if fuel == "coal" else 0.0
        if fuel in crossed:
            add(fuel, "fgas", crossed[fuel])
        if fuel == "bio":
            taken = final
        else:
            taken = final + blast - (sum(crossed.values()) if fuel == "gas" else 0.0)
            add(fuel, "f" + fuel, taken)
        add(fuel, "making", supply - burnt - taken - crossed.get(fuel, 0.0))
        if blast:
            add("fcoal", "factory", blast)
    for row in PLANTS:
        value = amount(row, ["B07_EL"])
        if value > 0:
            output["power"] += value
        else:
            add("power", "making", -value)
    for carrier, value in output.items():
        add("plant", carrier, value)
    add("plant", "lost", sum(v for (_, b), v in links.items() if b == "plant") - sum(output.values()))
    for carrier, columns in CARRIERS.items():
        for use, rows in USES.items():
            add(carrier, use, sum(amount(r, columns) for r in rows))
        add(carrier, "material", amount("B52_11", columns))
    into = lambda node: sum(v for (_, b), v in links.items() if b == node)
    out = lambda node: sum(v for (a, _), v in links.items() if a == node)
    for carrier in ("power", "heat"):
        add(carrier, "making", into(carrier) - out(carrier))

    supply = sum(amount("B07_GA", [c]) for c in {c for cs in (*FUELS.values(), ["B07_EL"]) for c in cs})
    if abs(supply - t["B09_TE", "B07_GA"]) > max(2, supply * .002):
        raise ValueError(f"supply is {supply:.0f}, published {t['B09_TE', 'B07_GA']:.0f}")
    final = sum(into(u) for u in (*USES, "material")) + min(0.0, amount(BLAST, FUELS["coal"]))
    if abs(final - t["B09_TE", "B24_NA"]) > max(2, supply * .002):
        raise ValueError(f"final use is {final:.0f}, published {t['B09_TE', 'B24_NA']:.0f}")
    nodes = {n for link in links for n in link} - {"inland", "import", "export", "lost", "making", "material", *USES}
    return links, max(off, *(abs(into(n) - out(n)) for n in nodes)) / supply


def main():
    mixes, people, listed = world.countries(), population(), []
    for iso in LANDS:
        years, worst = {}, (0, "")
        for year, cells in sorted(balance(fetch(iso)).items()):
            mix, count = mixes[iso].get(int(year), {}), people[iso].get(int(year))
            made = {n: float(mix.get(n.capitalize()) or 0) for n in ("hydro", "wind", "solar")}
            if not count or not sum(made.values()) and cells.get(("B07_EL", "B01_01")):
                print(iso, year, "skipped: no population or electricity mix")
                continue
            try:
                links, off = flows(cells, {n: v / (sum(made.values()) or 1) for n, v in made.items()})
            except (KeyError, ValueError) as error:
                print(iso, year, "skipped:", error)
                continue
            worst = max(worst, (off, year))
            years[year] = round(count / 1e6, 3), links, off
        links = list(dict.fromkeys(k for _, flow, _ in years.values() for k, v in flow.items() if v >= .05))
        common.save("balance", "land-" + iso.lower(), {"v": 1, "links": links, "off": {y: round(100 * o, 1) for y, (_, _, o) in years.items()}, "people": {y: p for y, (p, _, _) in years.items()},
                                                          "years": {y: [round(flow.get(k, 0), 1) for k in links] for y, (_, flow, _) in years.items()}})
        listed.append([iso, min(years), max(years)])
        print(iso, len(years), "years, largest gap", f"{worst[0]:.1%} in {worst[1]}")
    common.save("balance", "lands", {"v": 1, "fetched": datetime.date.today().isoformat(), "lands": listed})
