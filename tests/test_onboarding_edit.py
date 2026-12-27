"""「はじめに」を AI なしで進める入力（tools/onboarding_edit.py）と、その判定（tools/onboarding.py）。"""
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

import yaml

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import onboarding  # noqa: E402
import onboarding_edit  # noqa: E402


class OnboardingEditTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.data = Path(self.tmp.name) / "data"
        shutil.copytree(CORE / "template" / "workspace" / "data", self.data)

    def tearDown(self):
        self.tmp.cleanup()

    def load(self, name):
        return yaml.safe_load((self.data / name).read_text(encoding="utf-8"))

    def test_basics_writes_hours_name_and_meetings_without_duplicates(self):
        req = {"name": "田中", "work_start": "09:30", "work_end": "18:00",
               "meetings": [{"freq": "daily", "start": "09:30", "end": "09:45", "title": "朝会"},
                            {"freq": "tue", "start": "10:00", "end": "11:00", "title": "定例"},
                            {"freq": "daily", "start": "", "end": "", "title": ""}]}
        onboarding_edit.save_basics(self.data, req)
        onboarding_edit.save_basics(self.data, req)   # 2回送っても重ならない
        p = self.load("profile.yaml")
        self.assertEqual(p["work_hours"], {"start": "09:30", "end": "18:00"})
        self.assertEqual(p["every_weekday"], [{"time": "09:30-09:45", "title": "朝会"}])
        self.assertEqual(p["weekly_meetings"], {"tue": [{"time": "10:00-11:00", "title": "定例"}]})
        self.assertEqual(self.load("people.yaml")["me"]["name"], "田中")
        self.assertIn("preferences:", (self.data / "profile.yaml").read_text(encoding="utf-8"))   # ほかの欄は残る

    def test_basics_saves_lunch(self):
        onboarding_edit.save_basics(self.data, {"name": "田中", "work_start": "09:00", "work_end": "17:00", "lunch_start": "11:30", "lunch_end": "12:30"})
        self.assertEqual(self.load("profile.yaml")["lunch"], {"start": "11:30", "end": "12:30"})

    def test_first_steps_follow_the_data(self):
        st = {x["id"]: x["done"] for x in onboarding.first_steps({"n_daily": 1, "n_tasks": 0, "n_memos": 2, "reviewed": False})}
        self.assertEqual(st, {"plan": True, "task": False, "memo": True, "review": False})

    def test_basics_rejects_bad_input(self):
        base = {"name": "田中", "work_start": "09:00", "work_end": "17:00"}
        for bad in ({**base, "name": ""}, {**base, "work_end": "08:00"}, {**base, "lunch_start": "13:00", "lunch_end": "12:00"},
                    {**base, "meetings": [{"freq": "tue", "start": "11:00", "end": "10:00", "title": "x"}]},
                    {**base, "meetings": [{"freq": "xx", "start": "10:00", "end": "11:00", "title": "x"}]}):
            with self.assertRaises(ValueError):
                onboarding_edit.save_basics(self.data, bad)

    def test_add_person_appends_and_rejects_duplicates(self):
        onboarding_edit.add_person(self.data, {"name": "佐藤さん", "relation": "上司"})
        onboarding_edit.add_person(self.data, {"name": "鈴木さん"})
        with self.assertRaises(ValueError):
            onboarding_edit.add_person(self.data, {"name": "鈴木さん"})
        doc = self.load("people.yaml")
        self.assertEqual(doc["people"], [{"name": "佐藤さん", "relation": "上司"}, {"name": "鈴木さん"}])
        self.assertIn("me", doc)

    def test_add_project_picks_free_id(self):
        made = []
        projects = [{"id": "misc", "prefix": "MISC", "name": "その他"}, {"id": "p1", "prefix": "P1", "name": "既存"}]
        pid = onboarding_edit.add_project({"name": "新サービス"}, load_projects=lambda: projects,
                                          new_project=lambda *a: made.append(a))
        self.assertEqual(pid, "p2")
        self.assertEqual(made, [("p2", "P2", "新サービス", "")])
        with self.assertRaises(ValueError):
            onboarding_edit.add_project({"name": "既存"}, load_projects=lambda: projects, new_project=lambda *a: None)

    def test_ai_connection_counts_toward_setup_completion(self):
        ctx = {"profile": self.load("profile.yaml"), "projects": [{"id": "misc"}], "agents": []}
        st = onboarding.steps(ctx)
        self.assertEqual([s["id"] for s in st][:3], ["ai", "hours", "projects"])
        by = {s["id"]: s for s in st}
        self.assertFalse(by["ai"]["optional"])
        self.assertFalse(by["hours"]["done"])      # テンプレートの勤務時間だけでは済みにしない
        self.assertFalse(by["projects"]["done"])   # 「その他・庶務」だけでは済みにしない
        self.assertTrue(all(any(a["kind"] in ("form", "route") for a in s["actions"]) for s in st if not s["optional"] and s["id"] != "ai"))
        ctx.update(me_name="田中", projects=[{"id": "misc"}, {"id": "p1"}])
        pending = onboarding.summary(onboarding.steps(ctx))
        self.assertEqual(pending["need_left"], 1)
        self.assertEqual(pending["next"], "ai")
        ctx.update(agents=[{"id": "codex", "label": "Codex", "ok": True}])
        self.assertEqual(onboarding.summary(onboarding.steps(ctx))["need_left"], 0)

    def test_custom_preview_only_includes_the_current_enabled_skin(self):
        from unittest import mock
        ws = Path(self.tmp.name)
        skin = {"id": "custom", "kind": "skin", "theme": True, "dir": str(CORE / "packs" / "skin-fuji")}
        with mock.patch("packs.enabled_packs", return_value=[skin]):
            self.assertNotIn("custom", onboarding.palettes(CORE, ws, "other"))
            colors = onboarding.palettes(CORE, ws, "custom")
            self.assertEqual(colors["custom"], colors["skin-fuji"])

    def test_cloud_connection_needs_a_usable_allowance(self):
        from unittest import mock
        paid = {"linked": True, "plan": {"active": True, "ai": True}, "ai_usage_source": "plan",
                "allowance": {"included_remaining_microusd": 0, "purchased_remaining_microusd": 0}}
        with mock.patch("cloud_link.load", return_value={"token": "test"}), \
                mock.patch("account.status", return_value=paid), \
                mock.patch("account.trial_usage", return_value={"state": "closed"}) as trial:
            self.assertEqual(onboarding.cloud_ai_check(Path(self.tmp.name)), {"state": "setup", "reason": "empty"})
            trial.assert_not_called()
            paid["allowance"]["included_remaining_microusd"] = 100
            self.assertEqual(onboarding.cloud_ai_check(Path(self.tmp.name))["state"], "ready")
            paid["ai_usage_source"] = "payment_required"
            self.assertEqual(onboarding.cloud_ai_check(Path(self.tmp.name)), {"state": "setup", "reason": "payment"})
            trial.assert_not_called()
            paid["ai_usage_source"] = "trial"
            self.assertEqual(onboarding.cloud_ai_check(Path(self.tmp.name)), {"state": "setup", "reason": "plan"})
            trial.return_value = {"state": "ready", "remaining_pct": 50}
            self.assertEqual(onboarding.cloud_ai_check(Path(self.tmp.name))["state"], "ready")
            trial.return_value = {"state": "consent_required", "consent_url": "https://cloud.example/consent"}
            self.assertEqual(onboarding.cloud_ai_check(Path(self.tmp.name))["reason"], "consent")
            self.assertNotIn("desktop", onboarding.cloud_ai_check(Path(self.tmp.name)))
            paid["desktop"] = True
            self.assertTrue(onboarding.cloud_ai_check(Path(self.tmp.name))["desktop"])
            trial.return_value = {"state": "unavailable"}
            self.assertEqual(onboarding.cloud_ai_check(Path(self.tmp.name))["state"], "error")

    def test_optional_steps_open_dialogs(self):
        from unittest import mock
        ctx = {"profile": self.load("profile.yaml"), "projects": [{"id": "misc"}, {"id": "p1", "name": "新サービス"}], "agents": [], "people": ["佐藤さん"]}
        by = {s["id"]: s for s in onboarding.steps(ctx)}
        self.assertEqual(by["projects"]["projects"], ["新サービス"])   # 「その他・庶務」は出さない
        self.assertEqual(by["projects"]["people"], ["佐藤さん"])
        self.assertEqual([a["kind"] for a in by["docs"]["actions"]], ["add-folder"])
        self.assertEqual([a["kind"] for a in by["launcher"]["actions"]], ["add-launch"])
        with mock.patch.object(onboarding.sys, "platform", "linux"), mock.patch.object(onboarding, "_service_enabled", return_value=False):
            self.assertIn("autostart", [a["kind"] for a in {s["id"]: s for s in onboarding.steps(ctx)}["open"]["actions"]])

    def test_windows_startup_is_available_only_for_installed_app(self):
        from unittest import mock
        import autostart_windows

        workspace = Path(self.tmp.name) / "workspace"
        local = Path(self.tmp.name) / "local"
        core = local / "Programs" / "DayShirubePreview" / "app"
        core.mkdir(parents=True)
        (core / "DayShirube.exe").touch()
        ctx = {"core": str(core), "ws": str(workspace)}
        with mock.patch.object(onboarding.sys, "platform", "win32"), \
                mock.patch.dict("os.environ", {"LOCALAPPDATA": str(local)}), \
                mock.patch.object(autostart_windows, "_startup_dir", return_value=local):
            steps = {s["id"]: s for s in onboarding.steps(ctx)}
            self.assertFalse(steps["open"]["done"])
            self.assertEqual(steps["open"]["actions"][0]["kind"], "autostart")
            preview_link = local / "DayShirube Preview.lnk"
            preview_link.touch()
            steps = {s["id"]: s for s in onboarding.steps(ctx)}
            self.assertTrue(steps["open"]["done"])
            self.assertEqual(steps["open"]["actions"][0]["kind"], "autostart-off")
            onboarding_edit.disable_autostart(workspace, core)
            self.assertFalse(preview_link.exists())
            self.assertNotIn("open", [s["id"] for s in onboarding.steps({**ctx, "core": str(CORE)})])
            with self.assertRaises(ValueError):
                onboarding_edit.enable_autostart(workspace, CORE)

    def test_autostart_needs_the_app_in_applications(self):
        from unittest import mock
        res = "/Contents/Resources/python-arm64/bin/python3.13"
        with mock.patch.object(onboarding_edit.sys, "platform", "darwin"):
            for path, outside in (("/Applications/DayShirube.app" + res, False), (str(Path.home() / "Applications/DayShirube.app") + res, False),
                                  ("/Volumes/DayShirube/DayShirube.app" + res, True), (str(Path.home() / "Downloads/DayShirube.app") + res, True),
                                  ("/private/var/folders/x/T/AppTranslocation/AB12/d/DayShirube.app" + res, True), ("/opt/homebrew/bin/python3", False)):
                self.assertEqual(onboarding_edit.app_outside_applications(path), outside, path)
            ctx = {"profile": self.load("profile.yaml"), "projects": [], "agents": [], "ws": self.tmp.name}
            with mock.patch.object(onboarding_edit, "app_outside_applications", return_value=True), \
                    mock.patch.object(onboarding, "_service_enabled", return_value=False), mock.patch.object(onboarding.sys, "platform", "darwin"):
                step = {s["id"]: s for s in onboarding.steps(ctx)}["open"]
                self.assertEqual(step["actions"], [])   # ボタンを出さず、移すよう案内する
                self.assertIn("アプリケーション", step["why"])
                with self.assertRaises(ValueError):
                    onboarding_edit.enable_autostart(Path(self.tmp.name), CORE)


if __name__ == "__main__":
    unittest.main()
