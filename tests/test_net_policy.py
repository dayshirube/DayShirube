"""Settings > Network (tools/net_policy.py): the list of destinations is complete, and the switch holds back automatic work."""
from pathlib import Path
import re
import sys
import tempfile
import threading
import unittest
from unittest import mock

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import cli_updates  # noqa: E402
import mac_update  # noqa: E402
import net_policy  # noqa: E402
import pack_revoke  # noqa: E402
import update_notice  # noqa: E402

# Hosts in the source that DayShirube does not contact: links a person can open, release building, names used as data.
LINKS = {
    "aa.usno.navy.mil", "claude.com", "code.claude.com", "learn.chatgpt.com", "platform.openai.com", "developers.openai.com",
    "dayshirube.com", "frankfurter.dev", "developer.microsoft.com", "www.python.org", "github.com.helper",
    "api.nuget.org", "aka.ms", "files.pythonhosted.org", "pypi.org", "go.microsoft.com", "nsis.sourceforge.io", "dev.dayshirube.com",
    "repos.env.go.jp",  # Rebuilds the bundled wind map during development.
}
HOST = re.compile(r"https://([a-zA-Z0-9.-]+\.[a-z]{2,})|HTTPSConnection\(\"([a-z0-9.-]+)\"")
SAMPLE = re.compile(r"(^|\.)example(\.(com|org|net|jp))?$|\.(invalid|test|local)$")


def covered(host, known):
    return host in known or any(k.startswith("*.") and host.endswith(k[1:]) for k in known)


class Listed(unittest.TestCase):
    def test_every_host_in_the_source_has_a_row(self):
        import yaml
        known = {h for r in net_policy.ROWS for h in r["hosts"]} | LINKS
        for f in CORE.glob("packs/*/pack.yaml"):   # rows() adds these while the pack is on
            for url in (yaml.safe_load(f.read_text(encoding="utf-8")) or {}).get("network") or []:
                known.add(url.split("/")[2])
        missing = {}
        files = [*CORE.glob("tools/**/*.py"), *CORE.glob("tools/**/*.swift"), *CORE.glob("tools/**/*.cs"), *CORE.glob("packs/**/*.py")]
        for f in files:
            if ".build" in f.parts or f.name == "net_policy.py":
                continue
            for m in HOST.finditer(f.read_text(encoding="utf-8")):
                host = (m[1] or m[2]).lower()
                if not SAMPLE.search(host) and not covered(host, known):
                    missing.setdefault(host, str(f.relative_to(CORE)))
        self.assertEqual(missing, {}, "Add a row to net_policy.ROWS, or to LINKS here when DayShirube never connects")

    def test_rows_are_translated(self):
        words = (CORE / "app/js/locales/settings-network.js").read_text(encoding="utf-8")
        for path in (CORE / "app/js/locales").glob("*.js"):
            words += path.read_text(encoding="utf-8")
        for row in net_policy.ROWS:
            for text in (row["name"], row.get("when"), row.get("site"), row["send"]):
                if text and not text.isascii():
                    self.assertIn(f'"{text}":', words)
            self.assertTrue(row["hosts"] or row.get("site"), row["name"])

    def test_rows_follow_the_packs_on_this_pc(self):
        with tempfile.TemporaryDirectory() as tmp:
            pack = Path(tmp) / "sky"
            pack.mkdir()
            (pack / "pack.yaml").write_text("id: sky\nnetwork: [https://sky.example.com/v1]\n", encoding="utf-8")
            names = lambda rows: {r["name"] for r in rows}
            none = names(net_policy.rows(Path(tmp), []))
            some = net_policy.rows(Path(tmp), [{"id": "browser", "name": "Browser", "dir": tmp}, {"id": "sky", "name": "Sky", "dir": str(pack)}])
        self.assertNotIn("週間予報", none)
        self.assertNotIn("本体の部品の脆弱性の確認", none)   # not a git checkout
        self.assertIn("週間予報", names(some))
        self.assertEqual(some[-1]["hosts"], ["sky.example.com"])


class Switch(unittest.TestCase):
    def test_the_setting_keeps_the_other_lines_of_this_pc(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / "data").mkdir()
            self.assertFalse(net_policy.quiet(ws))
            f = ws / "data" / "local.yaml"
            f.write_text("skip: [recurring]   # other PC\n", encoding="utf-8")
            net_policy.set_quiet(ws, True)
            self.assertTrue(net_policy.quiet(ws))
            self.assertIn("skip: [recurring]   # other PC", f.read_text(encoding="utf-8"))
            net_policy.set_quiet(ws, False)
            self.assertFalse(net_policy.quiet(ws))
            for bad in (None, "true", 1):
                with self.assertRaises(ValueError):
                    net_policy.set_quiet(ws, bad)

    def test_the_server_functions_stay_offline_while_quiet(self):
        """Run in a workspace of its own, with every connection recorded instead of made."""
        code = """
import json, socket, sys, urllib.request
sys.path.insert(0, sys.argv[1] + "/tools")
seen = []
def refuse(*a, **k):
    seen.append(str(a[0]))
    raise OSError("offline test")
socket.create_connection = socket.getaddrinfo = refuse
import deps
import tasks
deps.check = lambda *a: seen.append("deps") or {"items": [], "counts": {}}
out = {}
for quiet in (True, False):
    import net_policy
    net_policy.set_quiet(tasks.ROOT, quiet)
    seen.clear()
    tasks.deps_status()
    deps = len(seen); seen.clear()
    tasks.refresh_icons()
    icons = len(seen); seen.clear()
    tasks.browser_weather_observation({"station": ["RJTT"]})
    out[str(quiet)] = [deps > 0, icons > 0, len(seen) > 0]
print(json.dumps(out))
"""
        import json
        import os
        import shutil
        import subprocess
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp) / "ws"
            shutil.copytree(CORE / "template" / "workspace", ws)
            (ws / "data" / "launcher.yaml").write_text(
                "groups:\n  - name: Sites\n    items:\n      - {id: site, name: Site, kind: url, target: 'https://site.example.com/'}\n", encoding="utf-8")
            (ws / "data" / "packs.yaml").write_text("installed_official: [basics, browser]\nenabled: []\n", encoding="utf-8")
            done = subprocess.run([sys.executable, "-c", code, str(CORE)], cwd=ws, capture_output=True, text=True, timeout=60,
                                  env={**os.environ, "BRIDGE_HOME": str(ws)})
        self.assertEqual(done.returncode, 0, done.stderr[-2000:])
        got = json.loads(done.stdout.strip().splitlines()[-1])
        git = (CORE / ".git").exists()   # the scan of components is for a git checkout only
        self.assertEqual(got, {"True": [False, False, False], "False": [git, True, True]})

    def run_loop(self, target, *args):
        """Let a loop take one turn: its sleep at the end of the turn stops it."""
        class Stop(BaseException):
            pass
        naps = iter([None] if target is not mac_update.Updater.poll else [])
        def nap(_seconds):
            try:
                next(naps)
            except StopIteration:
                raise Stop from None
        with mock.patch("time.sleep", nap), self.assertRaises(Stop):
            target(*args)

    def test_automatic_checks_wait_while_quiet(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            for held, calls in ((True, 0), (False, 1)):
                quiet = lambda held=held: held
                notice = update_notice.Notice("1.0.0", None)
                mac = mac_update.Updater.__new__(mac_update.Updater)
                with mock.patch.object(notice, "check") as a, mock.patch.object(mac_update.Updater, "check") as b, \
                        mock.patch.object(cli_updates, "tick") as c, mock.patch.object(pack_revoke, "_outside", return_value=True), \
                        mock.patch.object(pack_revoke, "check", return_value={}) as d:
                    self.run_loop(notice.poll, quiet)
                    self.run_loop(mac_update.Updater.poll, mac, quiet)
                    self.run_loop(cli_updates.loop, ws, quiet)
                    self.run_loop(pack_revoke.loop, ws, threading.Lock(), None, quiet)
                self.assertEqual([m.call_count for m in (a, b, c, d)], [calls] * 4, held)


if __name__ == "__main__":
    unittest.main()
