"""Check that sustained load is detected without alerts from spikes or missing samples."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import pc_health_mac
import pc_monitor
from pc_monitor import Monitor


class TestPcMonitor(unittest.TestCase):
    def setUp(self):
        # Existing fixtures use macOS pressure and swap data on every test host.
        platform = patch("pc_monitor.sys.platform", "darwin")
        platform.start()
        self.addCleanup(platform.stop)
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.notify = Mock()
        self.monitor = Monitor(Path(folder.name), self.notify)

    def enable(self, at=100):
        with patch("pc_monitor.time.time", return_value=at):
            self.monitor.set_enabled(True)

    def tick(self, at, cpu=90, pressure="normal"):
        sample = {"at": at, "cpu": cpu, "pressure": pressure, "swap": 8, "top_cpu": [], "top_mem": []}
        with patch("pc_monitor.sample", return_value=sample) as collect:
            self.monitor.tick()
        return collect

    def test_sample_reads_through_the_real_collectors(self):
        output = "CPU usage: \nCPU usage: 1% user, 75.0% idle\n1 40.0 10M Example\n"
        with patch.object(pc_health_mac, "_memory", return_value={"pressure": "normal", "swap_used": 1.5}), \
             patch.object(pc_health_mac, "_read", return_value="CPU usage: x\n" + output.split("\n", 1)[1]):
            current = pc_monitor.sample()
        self.assertEqual(current["cpu"], 25.0)
        self.assertEqual(current["swap"], 1.5)
        self.assertEqual(current["apps"]["rows"][0]["v"], 10)

    def test_memory_and_cpu_are_kept_per_app_for_every_sample(self):
        self.enable()
        with self.monitor.connect() as db, db:   # a history file from before apps were recorded
            db.execute("ALTER TABLE samples DROP COLUMN apps")
        self.tick(100, cpu=10)
        with self.monitor.connect() as db, db:
            db.execute("ALTER TABLE samples DROP COLUMN apps")
        with patch("pc_monitor.time.time", return_value=110):
            self.assertIsNone(self.monitor.view(1)["apps"])
        for at, size in ((130, 500), (160, 900)):
            sample = {"at": at, "cpu": 10, "pressure": "normal", "swap": 0, "top_cpu": [], "top_mem": [],
                      "apps": {"rows": [{"n": "Example", "v": size, "cpu": 1, "c": 1, "parts": []}]}}
            with patch("pc_monitor.sample", return_value=sample):
                self.monitor.tick()
        with patch("pc_monitor.time.time", return_value=200):
            history = self.monitor.view(1)
        self.assertEqual(len(history["samples"][-1]), 4)
        self.assertEqual(history["apps"]["rows"][0]["v"], 900)
        self.assertEqual(self.monitor.apps(130)["apps"]["rows"][0]["v"], 500)
        self.assertIsNone(self.monitor.apps(100)["apps"])
        self.assertIsNone(self.monitor.apps(131)["apps"])

    def test_windows_history_and_processes_are_recorded_when_load_persists(self):
        with patch("pc_monitor.sys.platform", "win32"):
            self.monitor = Monitor(self.monitor.path.parent, self.notify)
        self.enable()
        with patch("pc_monitor_windows.processes", return_value={"top_mem": [{"n": "Example", "v": 42}]}) as detail:
            for at in (100, 130, 160):
                sample = {"at": at, "cpu": 10, "pressure": "warn", "swap": None, "memory_pct": 88,
                          "top_cpu": [], "top_mem": []}
                with patch("pc_monitor.sample", return_value=sample):
                    self.monitor.tick()
        detail.assert_called_once()
        self.notify.assert_called_once()
        with patch("pc_monitor.time.time", return_value=200):
            history = self.monitor.view(1)
        self.assertEqual(history["platform"], "windows")
        self.assertEqual(history["samples"][-1], [160, 10, "warn", None, 88])
        self.assertEqual(history["events"][0]["top_mem"], [{"n": "Example", "v": 42}])
        self.assertEqual(history["events"][0]["reason"], "memory")

    def test_unexpected_error_does_not_stop_the_loop(self):
        class Stop(BaseException):
            pass

        with patch.object(self.monitor, "tick", side_effect=[TypeError("boom"), Stop()]) as tick, \
             patch.object(self.monitor.wake, "wait"), self.assertLogs("pc_monitor", "WARNING"):
            with self.assertRaises(Stop):
                self.monitor.run()
        self.assertEqual(tick.call_count, 2)
        self.assertTrue(self.monitor.error)

    def test_spikes_and_large_gaps_do_not_alert(self):
        self.tick(50).assert_not_called()
        self.enable()
        self.tick(100)
        self.tick(130, cpu=10)
        self.tick(160)
        self.tick(250)
        self.tick(280)
        self.notify.assert_not_called()
        self.tick(310)
        self.assertEqual(self.notify.call_args.args[0]["reason"], "cpu")

    def test_memory_alert_rearms_after_recovery(self):
        self.enable()
        for at in [100, 130, 160, 190]:
            self.tick(at, cpu=10, pressure="warn")
        self.assertEqual(self.notify.call_count, 1)
        self.assertEqual(self.notify.call_args.args[0]["reason"], "memory")
        for at in [220, 250, 280]:
            self.tick(at, cpu=10)
        for at in [310, 340, 370]:
            self.tick(at, pressure="critical")
        self.assertEqual(self.notify.call_count, 2)
        self.assertEqual(self.notify.call_args.args[0]["reason"], "both")
        with patch("pc_monitor.time.time", return_value=400):
            history = self.monitor.view(1)
        self.assertTrue(history["enabled"])
        self.assertEqual([row["at"] for row in history["events"]], [160, 370])
        self.assertEqual(len(history["samples"]), 10)

    def test_history_survives_restart_and_toggle_breaks_streak(self):
        self.enable()
        self.tick(100)
        self.tick(130)
        self.monitor = Monitor(self.monitor.path.parent, self.notify)
        with patch("pc_monitor.time.time", return_value=145):
            self.monitor.set_enabled(False)
            self.tick(155).assert_not_called()
        self.enable(160)
        self.tick(160)
        self.tick(190)
        self.notify.assert_not_called()
        self.tick(220)
        self.notify.assert_called_once()
        with patch("pc_monitor.time.time", return_value=300):
            self.assertEqual(len(self.monitor.view(1)["samples"]), 5)

    def test_prunes_old_samples_while_disabled(self):
        self.enable()
        self.tick(100)
        self.monitor.set_enabled(False)
        with patch("pc_monitor.time.time", return_value=90_000):
            self.monitor.tick()
        with self.monitor.connect() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM samples").fetchone()[0], 0)

    def test_notification_time_reopens_historical_sample(self):
        self.enable()
        for at in [100, 130, 160.125]:
            self.tick(at)
        event_at = self.notify.call_args.args[0]["at"]
        self.assertEqual(event_at, 160.125)
        with patch("pc_monitor.time.time", return_value=7000):
            self.assertEqual(self.monitor.view(1)["events"], [])
            history = self.monitor.view(1, event_at)
            self.assertEqual(history["end"] - history["start"], 3600)
            self.assertEqual(history["events"][0]["at"], event_at)
            self.assertEqual(history["samples"][-1][0], event_at)
            self.assertEqual(self.monitor.view(1, 130), self.monitor.view(1))
        with patch("pc_monitor.time.time", return_value=87_000):
            self.assertEqual(self.monitor.view(1, event_at), self.monitor.view(1))


if __name__ == "__main__":
    unittest.main()
