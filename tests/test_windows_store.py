"""The Microsoft Store package: its manifest, where data goes, and what the Store copy leaves out."""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock
from xml.etree import ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))

import first_run
import update_notice
import windows_store
import wintoast

NS = {"f": "http://schemas.microsoft.com/appx/manifest/foundation/windows10"}


class StorePackageTest(unittest.TestCase):
    def test_manifest_has_the_partner_center_identity(self):
        values = {"NAME": "1234Example.DayShirube", "PUBLISHER": "CN=ABCD", "PUBLISHER_DISPLAY_NAME": "Example & Co", "DISPLAY_NAME": "DayShirube"}
        payload = ET.fromstring(windows_store.manifest(values, "1.12.0").encode())
        found = payload.find("f:Identity", NS).attrib
        self.assertEqual((found["Name"], found["Publisher"], found["Version"]), ("1234Example.DayShirube", "CN=ABCD", "1.12.0.0"))
        self.assertEqual(payload.findtext("f:Properties/f:PublisherDisplayName", namespaces=NS), "Example & Co")
        capabilities = [x.attrib["Name"] for x in payload.find("f:Capabilities", NS)]
        self.assertEqual(capabilities, ["runFullTrust"])
        logo = payload.findtext("f:Properties/f:Logo", namespaces=NS).replace("\\", "/")
        self.assertTrue((windows_store.SOURCE / logo).is_file())

    def test_identity_and_version_are_checked(self):
        with mock.patch.dict(os.environ, {"DAYSHIRUBE_STORE_NAME": "x"}, clear=True), self.assertRaisesRegex(ValueError, "STORE_PUBLISHER"):
            windows_store.identity()
        with self.assertRaises(ValueError):
            windows_store.package_version("0.9.0")

    def test_prepare_leaves_the_tests_out_of_every_list(self):
        with tempfile.TemporaryDirectory() as directory:
            payload = Path(directory)
            for name in ("tests/資料.md", "app/a.js"):
                (payload / name).parent.mkdir()
                (payload / name).write_text("x", encoding="utf-8")
            (payload / "HASHES.json").write_text(json.dumps({"tests/資料.md": "1", "app/a.js": "2"}), encoding="utf-8")
            (payload / "MANIFEST.txt").write_text("tests/資料.md\napp/a.js\n", encoding="utf-8")
            windows_store.prepare(payload, windows_store.TEST_IDENTITY, "1.2.3")
            self.assertFalse((payload / "tests").exists())
            self.assertEqual(json.loads((payload / "HASHES.json").read_text()), {"app/a.js": "2"})
            self.assertEqual((payload / "MANIFEST.txt").read_text(), "app/a.js\n")
            self.assertTrue((payload / "AppxManifest.xml").is_file())


class StoreCopyTest(unittest.TestCase):
    def test_workspace_in_appdata_is_refused(self):
        with tempfile.TemporaryDirectory() as directory:
            local = Path(directory) / "AppData" / "Local"
            with mock.patch.dict(os.environ, {"LOCALAPPDATA": str(local), "APPDATA": str(local.parent / "Roaming")}):
                with self.assertRaisesRegex(SystemExit, "inside AppData"):
                    first_run.check_store_workspace(local / "DayShirube" / "Workspace")
                first_run.check_store_workspace(Path(directory) / "DayShirube")

    def test_the_store_updates_the_app(self):
        with mock.patch.object(update_notice, "STORE", True):
            self.assertIsNone(update_notice.Notice.for_server(Path(__file__).resolve().parents[1]))

    def test_notification_does_not_use_powershell(self):
        with mock.patch.object(wintoast, "STORE", True), mock.patch.object(wintoast, "available", return_value=True), \
                mock.patch.object(wintoast, "_show_packaged", return_value=True) as show, mock.patch.object(wintoast.subprocess, "run") as run:
            self.assertTrue(wintoast.show("Title", "Body", "http://localhost:8765/", sound=True))
        show.assert_called_once_with((b"Title", b"Body", b"http://localhost:8765/", b"Default"))
        run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
