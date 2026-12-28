"""Desktop Linux without Windows, and Windows without Chrome: opening things, the app list, the PC screen and starting at sign-in."""
from collections import Counter
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import linux_apps
import linux_menu
import linux_session
import open_target
import pc_health_linux
import windows_host
import wsl_env


def script(path: Path, body: str) -> None:
    path.write_text("#!/bin/sh\n" + body + "\n", encoding="utf-8")
    path.chmod(0o755)


class Folder(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.base = Path(folder.name).resolve()
        self.home, self.shared = self.base / "home", self.base / "shared"
        for p in (self.home, self.shared):
            (p / "applications").mkdir(parents=True)
        env = {"XDG_DATA_HOME": str(self.home), "XDG_DATA_DIRS": str(self.shared), "LC_ALL": "ja_JP.UTF-8"}
        patch = mock.patch.dict(os.environ, env)
        patch.start()
        self.addCleanup(patch.stop)

    def entry(self, name, *lines, base=None):
        f = (base or self.shared) / "applications" / name
        f.write_text("\n".join(["[Desktop Entry]", "Type=Application", *lines]) + "\n", encoding="utf-8")
        return f


class OpenTargetTest(Folder):
    def linux(self, value):
        return mock.patch.object(wsl_env, "native_linux", return_value=value)

    def test_windows_without_chrome_uses_the_default_browser(self):
        url = "https://example.com/?a=1&b=2"
        with self.linux(False), mock.patch.object(windows_host, "CHROME", str(self.base / "none.exe")):
            argv = open_target.argv("url", url, chrome=str(self.base / "gone.exe"), profile="Default")
        self.assertTrue(argv[0].endswith("rundll32.exe"))
        self.assertEqual(argv[1:], ["url.dll,FileProtocolHandler", url])

    def test_windows_finds_chrome_installed_for_one_user(self):
        chrome = self.base / "Google" / "Chrome" / "Application" / "chrome.exe"
        chrome.parent.mkdir(parents=True)
        chrome.touch()
        with self.linux(False), mock.patch.object(windows_host, "CHROME", str(self.base / "none.exe")), \
                mock.patch.object(windows_host, "NATIVE", True), mock.patch.dict(os.environ, {"LOCALAPPDATA": str(self.base)}):
            self.assertEqual(open_target.argv("url", "https://example.com", profile="Work"),
                             [str(chrome), "--profile-directory=Work", "https://example.com"])

    def test_linux_uses_no_windows_program(self):
        with self.linux(True), mock.patch.object(open_target.shutil, "which", return_value=None):
            self.assertEqual(open_target.argv("url", "https://example.com"), ["xdg-open", "https://example.com"])
            self.assertEqual(open_target.argv("open", str(self.base)), ["xdg-open", str(self.base)])
            self.assertEqual(open_target.argv("link", "onenote:x"), ["xdg-open", "onenote:x"])

    def test_only_web_addresses_and_existing_paths(self):
        for kind, target in (("url", "file:///etc/passwd"), ("url", "--flag"), ("open", str(self.base / "none")), ("exe", "/none"), ("other", "x")):
            with self.subTest(kind=kind, target=target), self.assertRaises(ValueError):
                open_target.argv(kind, target)


class SessionTest(Folder):
    def ensure(self, **env):
        shown = "DISPLAY=:0\nWAYLAND_DISPLAY=wayland-0\nHOME=/other\nXAUTHORITY=$'a\\nb'\n"
        with mock.patch.object(wsl_env, "native_linux", return_value=True), mock.patch.dict(os.environ, env, clear=True), \
                mock.patch.object(linux_session.subprocess, "run", return_value=mock.Mock(stdout=shown)) as run:
            linux_session.ensure()
            return dict(os.environ), run.called

    def test_a_service_learns_the_display(self):
        self.assertEqual(self.ensure(HOME="/me"), ({"HOME": "/me", "DISPLAY": ":0", "WAYLAND_DISPLAY": "wayland-0"}, True))

    def test_a_session_with_a_display_is_left_alone(self):
        self.assertEqual(self.ensure(DISPLAY=":1"), ({"DISPLAY": ":1"}, False))


class AppsTest(Folder):
    def test_reads_what_the_menu_shows(self):
        self.entry("calc.desktop", "Name=Calculator", "Name[ja]=電卓", 'Exec="/opt/my calc" --name %c %U', "[Desktop Action new]", "Exec=other")
        self.entry("quiet.desktop", "Name=Quiet", "Exec=quiet", "NoDisplay=true")
        self.entry("shell.desktop", "Name=Shell", "Exec=shell", "Terminal=true")
        self.entry("missing.desktop", "Name=Missing", "Exec=missing", "TryExec=/none/missing")
        self.assertEqual([(a["name"], a["alt"], a["argv"]) for a in linux_apps.apps()],
                         [("電卓", "Calculator", ["/opt/my calc", "--name", "電卓"])])
        self.assertEqual(linux_apps.argv("calc.desktop")[0], "/opt/my calc")
        with self.assertRaises(ValueError):
            linux_apps.argv("quiet.desktop")

    def test_the_home_folder_can_hide_a_system_app(self):
        self.entry("mail.desktop", "Name=Mail", "Exec=mail")
        self.entry("mail.desktop", "Name=Mail", "Exec=mail", "Hidden=true", base=self.home)
        self.assertEqual(linux_apps.apps(), [])

    def test_version_of_the_package(self):
        answers = {"-S": "libcalc:amd64: /a/calc.desktop\n", "-W": "libcalc:amd64\tlibcalc\t2:1.4.0-3ubuntu1\n"}
        with mock.patch.object(linux_apps, "_dpkg", side_effect=lambda *a: answers[a[0]]):
            self.assertEqual(linux_apps.versions(["/a/calc.desktop", "/a/other.desktop"]), {"/a/calc.desktop": "1.4.0"})

    @unittest.skipIf(os.name == "nt", "POSIX paths")
    def test_the_menu_entry_survives_a_difficult_path(self):
        ws = Path('/opt/My $App "x" `q` 100% \\ws')
        with mock.patch("onboarding.mark_desktop_shortcut") as mark:
            linux_menu.install(CORE, ws)
            self.assertEqual(mark.call_args.args[0], linux_menu.entry_path())
            self.assertEqual(linux_apps.argv("dayshirube.desktop"),
                             [sys.executable, str(CORE / "tools" / "first_run.py"), "--workspace", str(ws), "--detach"])
            linux_menu.remove()
        self.assertFalse(linux_menu.entry_path().exists())


class PcTest(Folder):
    def test_load_is_a_share_of_all_cores(self):
        before = (800, 1000, {(1, "0"): ("a", 10), (2, "0"): ("idle", 5)})
        after = (850, 1100, {(1, "0"): ("a", 30), (2, "0"): ("idle", 5), (3, "9"): ("a", 10)})
        self.assertEqual(pc_health_linux._load(before, after), (50.0, Counter({"a": 30.0})))

    @unittest.skipUnless(wsl_env.native_linux(), "needs desktop Linux")
    def test_status_and_watch_run_here(self):
        import pc_health
        import pc_watch
        d = pc_health.status()
        self.assertEqual((d["platform"], d["errors"]), ("linux", []))
        self.assertGreater(d["linux"]["mem_total"], 0)
        with mock.patch.object(pc_health_linux, "watch", return_value=([1.0], Counter(a=2), Counter(a=2))):
            self.assertEqual(pc_watch.watch(15)["top"], [{"n": "a", "avg": 2.0, "peak": 2}])
        with mock.patch.object(pc_health_linux.time, "sleep"):
            self.assertEqual(len(pc_health_linux.watch(2, 3)[0]), 2)
        with self.assertRaises(ValueError):
            pc_health.action({"action": "turbo"})

    def test_startup_entries(self):
        for base, extra in ((self.home, "Hidden=true"), (self.shared, "X-None=1")):
            (base / "autostart").mkdir()
            (base / "autostart" / "chat.desktop").write_text(f"[Desktop Entry]\nName=Chat\nExec=chat\n{extra}\n", encoding="utf-8")
        with mock.patch.dict(os.environ, {"XDG_CONFIG_HOME": str(self.home), "XDG_CONFIG_DIRS": str(self.shared)}), \
                mock.patch("pc_linux._run", side_effect=lambda *a: "sync.service enabled enabled\n" if "list-unit-files" in a else None):
            rows = pc_health_linux.startup()
        self.assertEqual([(r["n"], r["kind"], r.get("disabled"), r["running"]) for r in rows],
                         [("Chat", "autostart", True, None), ("sync", "systemd", None, False)])


@unittest.skipUnless(wsl_env.native_linux() and shutil.which("bash"), "needs desktop Linux")
class AutostartTest(Folder):
    def run_script(self, action, systemctl):
        bin_ = self.base / "bin"
        bin_.mkdir()
        script(bin_ / "systemctl", systemctl)
        script(bin_ / "sudo", f"touch {self.base}/asked")
        env = {**os.environ, "HOME": str(self.base), "USER": "me", "PATH": f"{bin_}:{os.environ['PATH']}",
               "BRIDGE_HOME": str(self.base), "BRIDGE_PYTHON": "/opt/my python/bin/python3"}
        return subprocess.run(["bash", str(CORE / "tools" / "autostart.sh"), action], env=env, capture_output=True, text=True, timeout=30)

    def test_registers_without_windows_or_administrator_rights(self):
        r = self.run_script("install", "exit 0")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertFalse((self.base / "asked").exists())
        unit = (self.base / ".config/systemd/user/bridge-serve.service").read_text(encoding="utf-8")
        self.assertIn(f'ExecStart="/opt/my python/bin/python3" "{CORE}/tools/tasks.py" serve 8765', unit)

    def test_says_why_it_cannot_register(self):
        r = self.run_script("install", "exit 1")
        self.assertEqual(r.returncode, 1)
        self.assertIn("systemd", r.stderr)


if __name__ == "__main__":
    unittest.main()
