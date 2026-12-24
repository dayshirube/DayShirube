"""The energy atlas, kept in moved-packs/ for the people who used it: only sources that may be shared, and loaders that keep the saved records on failure."""
import contextlib
import importlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
import unittest
from unittest import mock
import urllib.error

ROOT = Path(__file__).resolve().parents[1]
PACK = ROOT / "moved-packs/energy-atlas"
LOADERS = PACK / "skills/energy-atlas"
sys.path.insert(0, str(ROOT / "tools"))
import packs

NAMES = ("common", "town", "balance", "lands", "price", "world", "update")


class EnergyAtlas(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.ws = Path(temp.name).resolve()
        (self.ws / "data").mkdir()
        self.store = self.ws / "data/pack-store/energy-atlas"
        for patch in (mock.patch.dict(os.environ, {"BRIDGE_HOME": str(self.ws)}), mock.patch.object(sys, "path", [str(LOADERS), *sys.path]),
                      mock.patch.dict(sys.modules)):
            patch.start()
            self.addCleanup(patch.stop)
        for name in NAMES:
            sys.modules.pop(name, None)
        # The loaders set how their own streams handle characters; the ones of the test run stay as they are.
        with mock.patch.object(sys, "stdout", io.TextIOWrapper(io.BytesIO())), mock.patch.object(sys, "stderr", io.TextIOWrapper(io.BytesIO())):
            self.load = {name: importlib.import_module(name) for name in NAMES}
        self.common = self.load["common"]

    def quiet(self, work, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            result = work(*args)
        return result, out.getvalue()

    def record(self, group, key):
        return json.loads((self.store / f"group-{group}/{key}.json").read_text(encoding="utf-8"))

    def test_works_as_a_pack_of_the_workspace(self):
        def found():
            return [p for p in packs.list_packs(self.ws, check_updates=False) if p["id"] == "energy-atlas"]
        self.assertEqual(found(), [])   # the kept files are not offered or run by themselves
        shutil.copytree(PACK, self.ws / "packs/energy-atlas", ignore=shutil.ignore_patterns("__pycache__"))
        self.assertEqual(len(found()), 1)
        self.assertIsNone(packs.check_problem(found()[0]))
        self.assertFalse(found()[0]["enabled"])

    def test_sources_without_clear_terms_stay_out(self):
        text = "\n".join(p.read_text(encoding="utf-8") for p in PACK.rglob("*") if p.suffix in (".js", ".py", ".md", ".html"))
        for source in ("open-meteo", "comtrade", "japanesepower", "kyuden", "owid", "ourworldindata", "energyinst", "Energy Institute"):
            self.assertNotIn(source.lower(), text.lower())
        # JEPX asks for links to its top page only; the download address is for the loader.
        for path in (PACK / "power.js", PACK / "README.md", LOADERS / "SKILL.md"):
            links = re.findall(r"https://www\.jepx\.jp/[\w./]*", path.read_text(encoding="utf-8"))
            self.assertEqual(set(links), {"https://www.jepx.jp/"}, path)

    def test_every_file_the_page_reads_is_there(self):
        page = (PACK / "index.html").read_text(encoding="utf-8")
        for name in re.findall(r'(?:src|href)="([^"/]+)"', page):
            self.assertTrue((PACK / name).is_file(), name)

    def prices(self, days, slots=48):
        head = ["受渡日", "時刻コード", "システムプライス(円/kWh)", *(f"エリアプライス{a}(円/kWh)" for a in self.load["price"].AREAS)]
        rows = [[day, str(t + 1), "10.0", *(f"{t + i / 10:.2f}" for i in range(9))] for day in days for t in range(slots)]
        return "\r\n".join(",".join(r) for r in [head, *rows]).encode("cp932")

    def test_prices_by_month_without_half_days(self):
        price = self.load["price"]
        self.assertEqual(price.read(self.prices(["2026/12/01"], 47)), {})
        with mock.patch.object(self.common, "get", side_effect=[self.prices(["2026/03/31"]), self.prices(["2026/04/01", "2026/04/02"])]):
            self.quiet(price.main)
        index = self.record("price", "months")
        self.assertEqual((index["months"], index["last"]), (["2026-03", "2026-04"], "2026-04-02"))
        rows = self.record("price", "2026-04")["days"]["2026-04-01"]
        self.assertEqual((len(rows), rows[2]), (48, [2.0, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 10.0]))

    def test_one_failure_leaves_the_rest_and_the_old_record(self):
        self.quiet(self.common.save, "world", "elec-2000", {"v": 1, "rows": {"JPN": {}}})
        update = self.load["update"]
        with mock.patch.object(sys, "argv", ["update.py", "world", "price"]), \
                mock.patch.object(self.load["world"], "main", side_effect=ValueError("only 3 countries")), \
                mock.patch.object(self.load["price"], "main") as price:
            code, out = self.quiet(update.main)
        self.assertEqual(code, 1)
        self.assertIn("Not updated: world", out)
        price.assert_called_once()
        self.assertEqual(self.record("world", "elec-2000")["rows"], {"JPN": {}})

    def values(self, name, file):
        text = (PACK / file).read_text(encoding="utf-8")
        return json.loads(re.search(rf"^const {name}=(.*);$", text, re.M)[1])

    def loader(self, name):
        sys.modules.pop(name, None)
        return importlib.import_module(name)

    def test_roof_map_covers_the_towns_and_adds_up(self):
        towns, roofs, grid = self.values("TOWNS", "townmap.js"), self.values("TOWN_ROOF", "roofmap.js"), self.values("ROOF", "roofmap.js")
        self.assertEqual(set(roofs), set(towns))
        self.assertAlmostEqual(sum(sum(row[:5]) for row in roofs.values()) / 1e6, .455, delta=.001)   # TW, the total the ministry gives
        self.assertTrue(all(re.fullmatch(r"-?\d+(?:[a-e]+\d*)+", row) for row in grid["rows"].values()))

    def test_cells_come_back_from_their_rows(self):
        cells = {(-3, 0): 1, (-3, 1): 0, (-3, 5): 4, (12, 40): 2, (12, 41): 2, (12, 43): 3}
        rows = self.loader("wind").encode(cells)
        self.assertEqual(rows, {-3: "0ba3e", 12: "40cc1d"})

    def test_wind_map_covers_the_towns_of_the_page(self):
        towns, wind, grid = self.values("TOWNS", "townmap.js"), self.values("TOWN_WIND", "windmap.js"), self.values("WIND", "windmap.js")
        self.assertLessEqual(set(wind), set(towns))
        self.assertGreater(len(wind), .99 * len(towns))
        self.assertTrue(all(1 < mean < 15 and 0 <= strong <= 100 and count > 0 for mean, strong, count in wind.values()))
        self.assertTrue(all(re.fullmatch(r"-?\d+(?:[a-m]+\d*)+", row) for row in grid["rows"].values()))

    def test_wind_of_a_former_town_goes_to_the_town_of_today(self):
        wind = self.loader("wind")
        towns = {"04216": ("宮城県", "富谷市", 1), "01100": ("北海道", "札幌市", 1), "05202": ("秋田県", "能代市", 1)}
        self.assertEqual([wind.current(*place, towns) for place in (("05202", "能代市"), ("04423", "富谷町"), ("01101", "札幌市中央区"), ("05999", "消えた町"))],
                         ["05202", "04216", "01100", None])

    def test_a_refusal_is_not_asked_again(self):
        def answer(code):
            return urllib.error.HTTPError("https://example.com", code, "no", {}, io.BytesIO())
        with mock.patch.object(self.common.time, "sleep"), mock.patch.object(self.common.urllib.request, "urlopen", side_effect=lambda *a, **k: (_ for _ in ()).throw(answer(403))) as ask:
            with self.assertRaises(urllib.error.HTTPError):
                self.common.get("https://example.com")
            self.assertEqual(ask.call_count, 1)
            ask.side_effect = lambda *a, **k: (_ for _ in ()).throw(answer(503))
            with self.assertRaises(urllib.error.HTTPError):
                self.common.get("https://example.com")
            self.assertEqual(ask.call_count, 4)

    def test_works_where_no_more_processes_are_allowed(self):
        with mock.patch.object(self.common, "ProcessPoolExecutor", side_effect=PermissionError):
            self.assertEqual(self.common.spread(str, [1, 2]), ["1", "2"])

    def test_a_record_over_the_limit_is_not_written(self):
        with self.assertRaises(ValueError):
            self.common.save("town", "towns", "x" * self.common.LIMIT)
        self.assertFalse(self.store.exists())


if __name__ == "__main__":
    unittest.main()
