"""Keys that open screens: remembered in ui.yaml, and never moved by hiding a screen or adding a pack."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
SCRIPT = """
const src = require("fs").readFileSync(process.argv[1], "utf8");
const assign = new Function("SERVED", src + "; return navKeysAssign;")(false);
console.log(JSON.stringify(JSON.parse(process.argv[2]).map(args => assign(...args))));
"""


@unittest.skipUnless(shutil.which("node"), "needs node")
class AssignTest(unittest.TestCase):
    def assign(self, *calls):
        out = subprocess.run(["node", "-e", SCRIPT, str(APP / "app/js/core/nav-keys.js"), json.dumps(calls)],
                             capture_output=True, text=True, check=True)
        return json.loads(out.stdout)

    def test_first_time_follows_the_sidebar(self):
        [r] = self.assign([["chat", "today", "calendar", "packs"]])
        self.assertEqual(r["of"], {"chat": "c", "today": "1", "calendar": "2", "packs": "p"})
        self.assertEqual(r["kept"], {"today": "1", "calendar": "2"})

    def test_hiding_adding_and_reordering_move_nothing(self):
        saved = {"today": "1", "calendar": "2", "board": "3"}
        hidden, added, back = self.assign(
            [["today", "board"], saved],
            [["trend", "board", "today"], saved],
            [["today", "calendar", "board"], saved])
        self.assertEqual(hidden["of"], {"today": "1", "board": "3"})
        self.assertEqual(hidden["kept"], saved)
        self.assertEqual(added["of"], {"trend": "4", "board": "3", "today": "1"})
        self.assertEqual(back["of"], saved)

    def test_a_full_keyboard_takes_an_idle_letter(self):
        letters = [k for k in "1234567890qwertyuiopasdfghjklzxcvbnm" if k not in "cpatbfnmsvx"]
        saved = {f"r{i}": k for i, k in enumerate(letters)}
        shown = [r for r in saved if r not in ("r0", "r12")]   # one number and one letter are idle
        first, full = self.assign([[*shown, "new"], saved], [[*saved, "new"], saved])
        self.assertEqual(first["of"]["new"], saved["r12"])
        self.assertTrue(all(first["of"][r] == saved[r] for r in shown))
        self.assertNotIn("new", full["of"])

    def test_keys_in_use_elsewhere_are_not_taken(self):
        [r] = self.assign([["today", "x1", "x2"], {"today": "f", "x1": "c", "x2": "2"}, {"today": "n"}])
        self.assertEqual(r["of"], {"today": "1", "x1": "3", "x2": "2"})


class SaveTest(unittest.TestCase):
    def test_round_trip_and_checks(self):
        code = """
import sys; sys.path.insert(0, sys.argv[1])
import tasks
assert tasks.save_ui({"nav_keys": {"today": "1", "trend": "q"}, "nav_keys_previous": {}})["nav_keys"] == {"today": "1", "trend": "q"}
tasks.save_ui({"nav_hidden": ["trend"]})
assert tasks.load_ui()["nav_keys"] == {"today": "1", "trend": "q"}
for bad in ({"nav_keys": {"today": "1", "x": "1"}}, {"nav_keys": {"today": "12"}}, {"nav_keys": []},
            {"nav_keys": {"today": "2"}, "nav_keys_previous": {}}):
    try: tasks.save_ui(bad)
    except ValueError: pass
    else: raise SystemExit(f"accepted {bad}")
tasks.UI_FILE.write_text("nav_keys: {today: 1, Bad: 2, week: 1}\\n")
assert tasks.load_ui()["nav_keys"] == {"today": "1"}
"""
        with tempfile.TemporaryDirectory() as home:
            shutil.copytree(APP / "template/workspace/data", Path(home) / "data")
            r = subprocess.run([sys.executable, "-c", code, str(APP / "tools")], env={**os.environ, "BRIDGE_HOME": home},
                               cwd=home, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr[-1500:])


if __name__ == "__main__":
    unittest.main()
