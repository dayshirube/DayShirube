"""Rewrite windmap.js, the wind over land (development only: the figures are a simulation of 1991-2010 and do not change).

Source: the wind map of the Ministry of the Environment on REPOS, one shapefile per municipality, mean wind speed 80 m above ground on a mesh of about 500 m.
python3 -B wind.py --cache <folder>   about 1,900 small files, asked slowly; the folder keeps them for another run
"""
import argparse
import collections
from concurrent.futures import ThreadPoolExecutor
import http.cookiejar
import io
import json
import pathlib
import re
import struct
import time
import urllib.parse
import urllib.request
import zipfile

import common
import town

SITE = "https://repos.env.go.jp/web"
CELL = 8          # of the plane of townmap.js, about 2 km
LOW, STEP = 4, .5   # "a" is below 4.5 m/s, "b" below 5 and so on
# Towns that became a city of their own or joined one after the map was made.
MOVED = {"03305": "03216", "04423": "04216", "09367": "09203", "40305": "40231"}
STRONG = 6.5      # m/s, what the page calls a strong wind


def listed():
    """[(code, name)] of the municipalities of the time; the list is only given to a page with a session."""
    kept = common.CACHE / "wind-list.json"
    if kept.exists():
        return json.loads(kept.read_text(encoding="utf-8"))
    site = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    page = site.open(SITE + "/data/wind_map", timeout=60).read().decode()
    field = lambda name: re.search(r'value="([^"]*)"', re.search(rf'<input[^>]*id="{name}"[^>]*>', page)[0])[1]
    found = []
    for part in re.findall(r'<option\s+value="(\w+)"', page):
        form = urllib.parse.urlencode({"pref_cd": part, field("csrf_key"): field("csrf_value")}).encode()
        found += [(c["citycd"], c["cityname"]) for c in json.load(site.open(SITE + "/data/get_city_windstate", form, timeout=60))["results"]["city_list"]]
        time.sleep(.3)
    kept.write_text(json.dumps(found, ensure_ascii=False), encoding="utf-8")
    return found


def meshes(body):
    """(longitude, latitude, mean wind speed) from the table of a shapefile."""
    with zipfile.ZipFile(io.BytesIO(body)) as z:
        data = z.read(next(n for n in z.namelist() if n.lower().endswith(".dbf")))
    count, start, size = struct.unpack("<IHH", data[4:12])
    columns, at = {}, 1
    for i in range(32, start - 1, 32):
        columns[data[i:i + 11].split(b"\0")[0].decode()] = (at, at + data[i + 16])
        at += data[i + 16]
    cells = [columns[name] for name in ("X", "Y", "Avg")]
    for i in range(start, start + count * size, size):
        yield tuple(float(data[i + a:i + b]) for a, b in cells)


def current(code, name, towns):
    """Today's code: the same one, the city a town has become, or the designated city of a ward."""
    code = MOVED.get(code, code)
    if code in towns:
        return code
    return next((c for c, (_, city, _) in towns.items() if c[:2] == code[:2] and name.startswith(city)), None)


def encode(cells):
    """{row: text} of {(row, column): level}: a number skips columns, a letter is a cell."""
    rows, last = {}, {}
    for y, x in sorted(cells):
        gap = x - last[y] - 1 if y in last else x
        rows[y] = rows.get(y, "") + (str(gap) if gap or y not in last else "") + chr(97 + cells[y, x])
        last[y] = x
    return rows


def write(name, about, **values):
    body = f'"use strict";\n// {about}\n' + "".join(f"const {key}={json.dumps(value, separators=(',', ':'))};\n" for key, value in values.items())
    pathlib.Path(__file__).parents[2].joinpath(name).write_text(body, encoding="utf-8")
    print("Saved", name, len(body.encode()))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cache", required=True)
    common.use_cache(ap.parse_args().cache)
    towns, places = town.households(), listed()
    with ThreadPoolExecutor(3) as pool:
        bodies = list(pool.map(lambda p: common.get(f"{SITE}/dat/mounted/resources/windstate/land/{p[0]}.zip", f"wind-{p[0]}.zip"), places))
    speeds, grid, seen, lost = collections.defaultdict(list), collections.defaultdict(list), set(), []
    for (code, name), body in zip(places, bodies):
        now = current(code, name, towns)
        if not now:
            lost.append(code + name)
        for lon, lat, speed in meshes(body):
            if speed <= 0:
                continue
            if now:
                speeds[now].append(speed)
            place = round(lon, 3), round(lat, 3)
            if place not in seen:   # a mesh on a border is in the files of both sides; its number is only unique within a region
                seen.add(place)
                x, y = town.project(lon, lat, town.is_south(now or code))
                if -400 < y < 10600:
                    grid[int(y // CELL), int(x // CELL)].append(speed)
    print("Files", len(places), "meshes", len(seen), "without a municipality of today", lost)
    print("Municipalities", len(speeds), "without wind", [t[0] + t[1] for c, t in towns.items() if c not in speeds])
    rows = encode({place: max(0, min(12, int((sum(v) / len(v) - LOW) / STEP))) for place, v in grid.items()})
    by_town = {c: [round(sum(v) / len(v), 1), round(100 * sum(s >= STRONG for s in v) / len(v)), len(v)] for c, v in sorted(speeds.items())}
    write("windmap.js", "Written by wind.py. Wind map (2014) of the Ministry of the Environment, from REPOS (PDL1.0), reduced to cells of about 2 km.\n"
          f'// WIND: rows of cells on the plane of townmap.js; a number skips cells, a letter is a cell ("a" below {LOW + STEP} m/s, then steps of {STEP}).\n'
          f"// TOWN_WIND: code: [mean wind speed in m/s, share of the land with {STRONG} m/s or more in %, meshes of 500 m]",
          WIND=dict(cell=CELL, low=LOW, step=STEP, strong=STRONG, rows=rows), TOWN_WIND=by_town)


if __name__ == "__main__":
    main()
