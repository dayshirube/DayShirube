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
import linux_terminal
import linuxnotify
import open_target
import onboarding_edit
import pc_health_linux
import pc_monitor
import pc_monitor_linux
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
        calc, other = (str(self.entry(f"{n}.desktop", f"Name={n}", "Exec=x")) for n in ("calc", "other"))
        answers = {"-S": f"libcalc:amd64: {calc}\n", "-W": "libcalc:amd64\tlibcalc\t2:1.4.0-3ubuntu1\n"}
        with mock.patch.object(linux_apps, "_run", side_effect=lambda name, *a: answers[a[0]] if name == "dpkg-query" else ""):
            self.assertEqual(linux_apps.versions([calc, other]), {calc: "1.4.0"})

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

    def test_turning_it_off_leaves_the_running_server_alone(self):
        log = self.base / "log"
        self.assertEqual(self.run_script("disable", f'echo "$@" >> {log}').returncode, 0)
        self.assertEqual(log.read_text(), "--user disable bridge-serve.service\n")
        with mock.patch.object(onboarding_edit.subprocess, "run") as run:
            run.return_value.returncode = 0
            onboarding_edit.disable_autostart(self.base, CORE)
            self.assertEqual(run.call_args.args[0], ["bash", str(CORE / "tools" / "autostart.sh"), "disable"])
            run.return_value = subprocess.CompletedProcess([], 1, "", "no service")
            with self.assertRaisesRegex(ValueError, "no service"):
                onboarding_edit.disable_autostart(self.base, CORE)

    def test_says_why_it_cannot_register(self):
        r = self.run_script("install", "exit 1")
        self.assertEqual(r.returncode, 1)
        self.assertIn("systemd", r.stderr)


class PackageVersionsTest(Folder):
    def test_each_kind_of_package(self):
        rpm = [str(self.entry(f"{n}.desktop", f"Name={n}", "Exec=x")) for n in ("one", "two", "none")]
        flat = [str(self.entry("org.example.Flat.desktop", "Name=F", "Exec=x", "X-Flatpak=org.example.Flat", base=b)) for b in (self.shared, self.home)]
        snap = str(self.entry("chat_chat.desktop", "Name=S", "Exec=x", "X-SnapInstanceName=chat"))
        answers = {
            "rpm": f"2.0\t{rpm[1]}\n2.0\t/usr/bin/two\nfile {rpm[2]} is not owned by any package\n1.0\t{rpm[0]}\n",
            "flatpak": "org.example.Flat\tsystem\t5.0\norg.example.Flat\tuser\t6.0\norg.example.Old\tuser\n",
            "snap": "Name  Version  Rev  Tracking  Publisher  Notes\nchat  7.1  12  latest/stable  example  -\n"}
        with mock.patch.object(linux_apps, "_run", side_effect=lambda name, *a: answers.get(name, "")), \
                mock.patch.object(linux_apps.shutil, "which", return_value="/usr/bin/rpm"), mock.patch.object(Path, "home", return_value=self.home):
            found = linux_apps.versions([*rpm, *flat, snap])
        self.assertEqual(found, {rpm[0]: "1.0", rpm[1]: "2.0", flat[0]: "5.0", flat[1]: "6.0", snap: "7.1"})


@unittest.skipUnless(wsl_env.native_linux(), "needs desktop Linux")
class DesktopTest(Folder):
    def setUp(self):
        super().setUp()
        self.bin = self.base / "bin"
        self.bin.mkdir()
        patch = mock.patch.dict(os.environ, {"PATH": f"{self.bin}:/usr/bin:/bin", "DISPLAY": ":9"})
        patch.start()
        self.addCleanup(patch.stop)

    def test_a_clicked_notification_opens_its_link(self):
        url, opened = "http://localhost:8765/#/chat?a=1&b='$(id)", self.base / "opened"
        script(self.bin / "xdg-open", f'printf %s "$1" > {opened}')
        for body, shown, link in (("echo default", True, url), ("exit 0", True, None), ("exit 1", False, None)):
            opened.unlink(missing_ok=True)
            script(self.bin / "notify-send", f'printf "%s\\n" "$@" > {self.base}/args; {body}')
            self.assertEqual(linuxnotify._show_with_link("-Title", "A&B", url, False), shown)
            self.assertEqual(opened.read_text() if opened.exists() else None, link)
            self.assertEqual((self.base / "args").read_text().splitlines()[-3:], ["--", "-Title", "A&amp;B"])

    def test_the_link_is_dropped_when_the_desktop_cannot_open_it(self):
        with mock.patch.object(linuxnotify, "_answer", return_value="(['body'],)") as call, \
                mock.patch.object(linuxnotify, "_sends_actions", return_value=True), mock.patch.object(linuxnotify, "_show_with_link") as link:
            self.assertFalse(linuxnotify.opens_url())
            self.assertTrue(linuxnotify.show("Title", "Body", url="http://localhost:8765/"))
            link.assert_not_called()
            self.assertEqual(call.call_args.args[0], "Notify")

    def test_runs_a_command_in_the_terminal_that_is_installed(self):
        script(self.bin / "myterm", 'shift; exec "$@"')
        out = self.base / "out"
        with mock.patch.object(linux_terminal, "TERMINALS", {"missing-term": (), "myterm": ("-e",)}):
            linux_terminal.run(["/bin/sh", "-c", f'printf "%s|" "$@" > {out}', "sh", "a b", "$(id)"])
            self.assertEqual(out.read_text(), "a b|$(id)|")
            with mock.patch.dict(os.environ, {"DISPLAY": "", "WAYLAND_DISPLAY": ""}), mock.patch.object(linux_session, "ensure"):
                self.assertFalse(linux_terminal.available())
        with mock.patch.object(linux_terminal, "TERMINALS", {"missing-term": ()}), self.assertRaises(OSError):
            linux_terminal.run(["true"])


@unittest.skipUnless(wsl_env.native_linux(), "reads /proc")
class LoadHistoryTest(unittest.TestCase):
    def test_sample_reads_this_computer(self):
        with mock.patch.object(pc_monitor_linux, "_LAST", []):
            row = pc_monitor.sample()
        self.assertTrue(0 <= row["cpu"] <= 100 and 0 < row["memory_pct"] <= 100, row)

    def test_cpu_is_the_average_since_the_last_sample(self):
        memory = {"MemTotal": 10, "MemAvailable": 0.8}
        with mock.patch.object(pc_monitor_linux, "_LAST", [(pc_monitor_linux.time.monotonic(), 100, 200)]), \
                mock.patch.object(pc_monitor_linux, "_cpu_ticks", return_value=(125, 300)), \
                mock.patch.object(pc_monitor_linux, "meminfo", return_value=memory):
            row = pc_monitor_linux.sample()
        self.assertEqual((row["cpu"], row["memory_pct"], row["pressure"]), (75.0, 92, "warn"))

    def test_sustained_load_is_recorded_with_its_processes(self):
        with tempfile.TemporaryDirectory() as folder:
            notify = mock.Mock()
            monitor = pc_monitor.Monitor(Path(folder), notify)
            with mock.patch.object(pc_monitor.time, "time", return_value=100):
                monitor.set_enabled(True)
            with mock.patch.object(pc_monitor_linux, "processes", return_value={"top_mem": [{"n": "example", "v": 9}], "top_cpu": []}):
                for at in (100, 130, 160):
                    row = {"at": at, "cpu": 5, "pressure": "warn", "swap": 1.5, "memory_pct": 92, "top_cpu": [], "top_mem": []}
                    with mock.patch.object(pc_monitor, "sample", return_value=row):
                        monitor.tick()
            with mock.patch.object(pc_monitor.time, "time", return_value=200):
                view = monitor.view(1)
        notify.assert_called_once()
        self.assertEqual((view["platform"], view["samples"][-1]), ("linux", [160, 5, "warn", 1.5, 92]))
        self.assertEqual((view["events"][0]["reason"], view["events"][0]["top_mem"]), ("memory", [{"n": "example", "v": 9}]))


if __name__ == "__main__":
    unittest.main()
