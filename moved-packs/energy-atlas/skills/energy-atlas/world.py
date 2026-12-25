"""The electricity mix of every country for "日本と世界", from Ember's Yearly Electricity Data (CC BY 4.0).

Records (group "world"): "elec-2000" and "elec-2013" hold {country: {year: the columns of POWER, net imports, gCO2/kWh}} in TWh.
"""
import csv
import io

import common

SOURCE = "https://files.ember-energy.org/public-downloads/generation/outputs/release_generation_yearly_global.csv"
FIRST, SPLIT = 2000, 2013
POWER = ["Coal", "Gas", "Other fossil", "Nuclear", "Hydro", "Wind", "Solar", "Bioenergy", "Other renewables"]


def short(text, digits=3):
    """Three significant digits are enough to draw and keep the records small."""
    if text == "":
        return None
    value = float(f"{float(text):.{digits}g}")
    return int(value) if value == int(value) else value


def countries():
    """{country: {year: {source: TWh, "co2": g/kWh}}}"""
    found = {}
    for row in csv.DictReader(io.StringIO(common.get(SOURCE, "ember.csv").decode("utf-8-sig"))):
        iso, year = row["ISO 3 code"], int(row["Year"])
        if len(iso) == 3 and year >= FIRST:
            cells = found.setdefault(iso, {}).setdefault(year, {})
            cells[row["Electricity source"]] = row["Generation (TWh)"]
            if row["Electricity source"] == "Total generation":
                cells["co2"] = row["Emissions intensity (gCO2e/kWh)"]
    return found


def main():
    data = countries()
    if len(data) < 150 or "JPN" not in data:
        raise ValueError(f"only {len(data)} countries")
    for start, end in ((FIRST, SPLIT), (SPLIT, 9999)):
        rows = {}
        for iso, years in data.items():
            for year, cells in years.items():
                if start <= year < end and float(cells.get("Total generation") or 0):
                    rows.setdefault(iso, {})[year] = [short(cells.get(c, "")) for c in (*POWER, "Net imports", "co2")]
        common.save("world", f"elec-{start}", {"v": 1, "rows": rows})
