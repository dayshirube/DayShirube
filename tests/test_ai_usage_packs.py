"""The AI usage packs, kept in moved-packs/ for the people who used them: opt-in, and pointed at the right workspace."""
import importlib.util
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import packs

MOVED = ROOT / "moved-packs"
IDS = ("token-coach", "ai-burden")
COACH = "token-coach/skills/token-coach/collect.py"


def load(path: Path, name: str):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class AiUsagePacks(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.ws, self.home = self.base / "ws", self.base / "home"
        (self.ws / "data").mkdir(parents=True)
        self.home.mkdir()

    def pack(self, pid):
        found = [p for p in packs.list_packs(self.ws, check_updates=False) if p["id"] == pid]
        self.assertEqual(len(found), 1)
        self.assertIsNone(packs.check_problem(found[0]))
        return found[0]

    def add(self, pid):
        shutil.copytree(MOVED / pid, self.ws / "packs" / pid, ignore=shutil.ignore_patterns("__pycache__"))

    def run_collect(self, pid, env, *args):
        clean = {k: v for k, v in os.environ.items() if k not in ("BRIDGE_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME")}
        # A temporary HOME hides the user site where the application dependency may be installed.
        clean["PYTHONPATH"] = os.pathsep.join(filter(None, [str(Path(yaml.__file__).resolve().parents[1]), clean.get("PYTHONPATH")]))
        return subprocess.run([sys.executable, "-B", str(MOVED / pid / "skills" / pid / "collect.py"), *args], input="",
                              env={**clean, "HOME": str(self.home), "USERPROFILE": str(self.home), **env},
                              cwd=self.base, capture_output=True, text=True, encoding="utf-8", timeout=60)

    def test_off_until_the_person_turns_it_on(self):
        for pid in IDS:
            with self.subTest(pid):
                self.assertNotIn(pid, [p["id"] for p in packs.list_packs(self.ws, check_updates=False)])   # kept, not offered
                self.add(pid)
                self.assertFalse(self.pack(pid)["enabled"])
                packs.set_enabled(self.ws, pid, True, confirm=True)
                p = self.pack(pid)
                self.assertTrue(p["enabled"] and not p["official"])
                self.assertEqual((p["permissions"], p["own_skills"], bool(p["server"])), (["records"], [pid], False))
                policy = packs.frame_file(self.ws, pid, "index.html")[2]
                self.assertIn("connect-src 'none'", policy)

    def test_history_requires_boolean_opt_in_even_for_workers_and_lab_costs(self):
        costs = load(MOVED / "ai-burden/skills/ai-burden/costs.py", "fixture_costs")
        store = self.ws / "data/pack-store/token-coach"
        store.mkdir(parents=True)
        (store / "old").write_text("keep")
        profile = self.ws / "data/profile.yaml"
        for text in (None, "preferences: [", 'preferences: {token_coach_history: "true"}',
                     "preferences: {auto_learning_notes: true}", "preferences: {token_coach_history: false}"):
            with self.subTest(text=text):
                if text:
                    profile.write_text(text)
                self.assertIsNone(costs.token_coach(self.ws))
                for flag in ("--report", "--worker"):
                    done = self.run_collect("token-coach", {"BRIDGE_HOME": str(self.ws)}, flag)
                    self.assertEqual(done.returncode, 2)
                    self.assertIn("会話履歴", done.stderr)
                    self.assertEqual(done.stdout, "")
                self.assertEqual(list(store.iterdir()), [store / "old"])
                self.assertFalse((self.ws / ".bridge").exists())

    def test_collecting_writes_to_the_chosen_workspace_not_the_app(self):
        (self.ws / "data/profile.yaml").write_text("preferences: {token_coach_history: true}")
        for i in range(2):
            session = self.home / f".claude/projects/sample/test{i}.jsonl"
            session.parent.mkdir(parents=True, exist_ok=True)
            session.write_text('{}\n')
        (self.home / ".config/bridge").mkdir(parents=True)
        (self.home / ".config/bridge/home").write_text(f"{self.ws}\n", encoding="utf-8")
        for pid, output in (("token-coach", "group-usage"), ("ai-burden", "group-stats")):
            for env in ({}, {"BRIDGE_HOME": str(self.ws)}):
                with self.subTest(pid, env=bool(env)):
                    done = self.run_collect(pid, env)
                    self.assertEqual(done.returncode, 0, done.stderr)
                    self.assertTrue(any((self.ws / "data/pack-store" / pid / output).glob("*.json")))
        self.assertFalse((ROOT / "data/pack-store").exists())

    def test_costs_use_the_prices_beside_the_pack_only_for_people_who_use_that_pack(self):
        (self.ws / "data/profile.yaml").write_text("preferences: {token_coach_history: true}")
        costs = load(MOVED / "ai-burden/skills/ai-burden/costs.py", "ai_burden_costs")
        self.assertIsNone(costs.token_coach(self.ws))
        (self.ws / "data/pack-store/token-coach").mkdir(parents=True)
        self.assertEqual(Path(costs.token_coach(self.ws).__file__), MOVED / COACH)
        own = self.ws / "packs" / COACH
        own.parent.mkdir(parents=True)
        own.write_text("PRICES = {}\n")
        self.assertEqual(Path(costs.token_coach(self.ws).__file__), own)


if __name__ == "__main__":
    unittest.main()
