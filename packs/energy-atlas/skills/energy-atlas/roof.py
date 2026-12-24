"""Rewrite roofmap.js, the solar power that fits on buildings (development only: the estimate of 2021 does not change).

Source: the solar potential (buildings) of the Ministry of the Environment on REPOS, one shapefile of about 160 MB with 1.6 million meshes of 500 m.
python3 -B roof.py --cache <folder>   the folder keeps the download for another run
"""
import argparse
import collections
import io
import math
import pathlib
import struct
import zipfile

import common
import town
import wind

SOURCE = wind.SITE + "/dat/mounted/potential/sunlight/building_land/R3_pv_grid500.zip"
CELL = 4   # of the plane of townmap.js, about 1 km
LIMITS = [500, 2500, 7500, 15000]   # kW per square kilometre, between the five colours
# Kinds of buildings on the page, from the columns of the table: public offices, hospitals, schools, houses, flats, factories, others, stations.
KINDS = [("004",), ("005",), ("006",), ("001", "002", "003"), ("007", "008")]
RECORD = 136   # bytes of a square in the .shp file


def meshes(body):
    """(code, name, longitude, latitude, [kW per kind], kWh a year) of every mesh."""
    with zipfile.ZipFile(io.BytesIO(body)) as z, z.open("R3_pv_grid500.dbf") as table, z.open("R3_pv_grid500.shp") as shapes:
        count, start, size = struct.unpack("<IHH", table.read(12)[4:12])
        head = table.read(start - 12)
        columns, at = {}, 1
        for i in range(20, len(head) - 1, 32):
            columns[head[i:i + 11].split(b"\0")[0].decode()] = (at, at + head[i + 16])
            at += head[i + 16]
        shapes.read(100)
        text = lambda row, name: row[slice(*columns[name])].decode("utf-8").strip()
        number = lambda row, name: float(row[slice(*columns[name])] or 0)
        for _ in range(count):
            row, shape = table.read(size), shapes.read(RECORD)
            if struct.unpack(">i", shape[4:8])[0] * 2 + 8 != RECORD:
                raise ValueError("a mesh is not a square")
            west, south, east, north = struct.unpack("<4d", shape[12:44])
            total = number(row, "PV_B999_IC")
            kinds = [sum(number(row, f"PV_B{k}_IC") for k in group) for group in KINDS] if total else [0] * len(KINDS)
            if abs(sum(kinds) - total) > 1:
                raise ValueError(f"kinds do not add up: {row[:80]}")
            yield text(row, "MUNIC_CODE"), text(row, "MUNICIPAL"), (west + east) / 2, (south + north) / 2, kinds, number(row, "PV_B999_PG")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cache", required=True)
    common.use_cache(ap.parse_args().cache)
    towns, known, lost = town.households(), {}, collections.Counter()
    grid, sums = collections.defaultdict(lambda: [0.0, 0.0]), {}
    for code, name, lon, lat, kinds, energy in meshes(common.get(SOURCE, "roof.zip", limit=400_000_000)):
        if (code, name) not in known:
            known[code, name] = wind.current(code, name, towns)
        now, total = known[code, name], sum(kinds)
        if total and not now:
            lost[code + name] += round(total)
        if now and total:
            row = sums.setdefault(now, [0.0] * (len(KINDS) + 1))
            for i, value in enumerate((*kinds, energy)):
                row[i] += value
        x, y = town.project(lon, lat, town.is_south(now or code))
        if -400 < y < 10600:
            cell = grid[int(y // CELL), int(x // CELL)]
            cell[0] += total
            cell[1] += (111.0 / 240) * (111.32 * math.cos(math.radians(lat)) / 160)   # square kilometres of a mesh, 15 by 22.5 seconds
    print("Without a municipality of today, kW", dict(lost))
    print("Municipalities", len(sums), "without buildings", [t[0] + t[1] for c, t in towns.items() if c not in sums])
    print("Total in 10,000 kW", [round(sum(s[i] for s in sums.values()) / 1e4) for i in range(len(KINDS))], "TWh", round(sum(s[-1] for s in sums.values()) / 1e9))
    rows = wind.encode({place: sum(kw / area >= limit for limit in LIMITS) for place, (kw, area) in grid.items() if kw})
    by_town = {c: [*(round(v / 1000, 1) for v in s[:-1]), round(s[-1] / 1e6)] for c, s in sorted(sums.items())}
    wind.write("roofmap.js", "Written by roof.py. Solar potential of buildings (2021) of the Ministry of the Environment, from REPOS (PDL1.0), reduced to cells of about 1 km.\n"
               f'// ROOF: rows of cells on the plane of townmap.js; a number skips cells, a letter is a cell ("a" below {LIMITS[0]} kW per square kilometre, then up to {LIMITS}).\n'
               "// TOWN_ROOF: code: [houses, flats, factories and warehouses, public offices, hospitals and schools, other buildings in MW, all of them in GWh a year]",
               ROOF=dict(cell=CELL, limits=LIMITS, rows=rows), TOWN_ROOF=by_town)


if __name__ == "__main__":
    main()
