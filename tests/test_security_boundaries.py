"""Regression checks for the desktop, relay and workspace file boundaries."""
import json
from pathlib import Path
import ssl
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import extensions
from contained_paths import child
import pack_catalog
import pack_publish
import skill_grow
import skill_seed
import pack_bundle
import pack_code_fork
import pack_fork
import packs
import pc_running_mac as mac
import relay_link
import skill_import


class DesktopTests(unittest.TestCase):
    def test_quit_uses_fixed_program_and_data_only_input(self):
        app = "/Applications/Example App.app"
        with patch.object(mac, "foreground_apps", return_value={app: "Example"}), \
                patch.object(mac, "_procs", return_value={}), \
                patch.object(mac.subprocess, "run") as run:
            run.return_value.stdout = "ok\n"
            with self.assertRaises(ValueError):
                mac.quit_app("/Applications/Unknown.app")
            with patch.object(mac, "_protected", return_value={app}), self.assertRaises(ValueError):
                mac.quit_app(app)
            run.assert_not_called()
            self.assertEqual(mac.quit_app(app), "Example")
            self.assertEqual(tuple(run.call_args.args[0]), ("/usr/bin/osascript", "-l", "JavaScript", "-e", mac.QUIT_JS))
            self.assertEqual(run.call_args.kwargs["input"], app)
            self.assertFalse(run.call_args.kwargs.get("shell"))

    def test_relay_transport(self):
        with patch.object(relay_link.socket, "create_connection") as connect:
            raw = connect.return_value
            raw.recv.return_value = b"HTTP/1.1 101 Switching Protocols\r\n\r\n"
            for host in ("localhost", "127.0.0.1", "[::1]"):
                self.assertIs(relay_link.WS(f"ws://{host}:9000/").sock, raw)
            connect.reset_mock()
            for url in ("ws://example.invalid/", "http://localhost/", "ws://localhost.example.invalid/"):
                with self.assertRaises(ValueError):
                    relay_link.WS(url)
            connect.assert_not_called()

    def test_relay_minimum_tls_and_hostname(self):
        context = Mock(minimum_version=ssl.TLSVersion.MINIMUM_SUPPORTED, check_hostname=True,
                       verify_mode=ssl.CERT_REQUIRED)
        context.wrap_socket.return_value.recv.return_value = b"HTTP/1.1 101 Switching Protocols\r\n\r\n"
        with patch.object(relay_link.socket, "create_connection") as connect, \
                patch.object(relay_link.ssl, "create_default_context", return_value=context):
            relay_link.WS("wss://example.invalid/relay")
            self.assertGreaterEqual(context.minimum_version, ssl.TLSVersion.TLSv1_2)
            context.wrap_socket.assert_called_once_with(connect.return_value, server_hostname="example.invalid")
            context.minimum_version = ssl.TLSVersion.TLSv1_3
            relay_link.WS("wss://example.invalid/relay")
            self.assertEqual(context.minimum_version, ssl.TLSVersion.TLSv1_3)
            connect.reset_mock()
            context.check_hostname = False
            with self.assertRaises(ssl.SSLError):
                relay_link.WS("wss://example.invalid/relay")
            connect.assert_not_called()


class FileTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.ws = self.root / "workspace"
        self.ws.mkdir()
        self.other = self.root / "other.txt"
        self.other.write_text("fixture")
        self.source = self.root / "source"
        self.source.mkdir()
        (self.source / "SKILL.md").write_text("---\nname: sample\n---\nExample\n")
        links = patch.object(skill_import, "_relink")
        links.start()
        self.addCleanup(links.stop)

    def test_portable_relative_names(self):
        for name in ("..", "../x", "/x", r"a\..\b", r"C:\x", "file:stream", "a\x00b"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                child(self.ws, name)
        self.assertEqual(child(self.ws, "a/b"), self.ws / "a/b")

    def test_pack_asset_must_be_regular_and_unlinked(self):
        folder = self.source
        (folder / "view.html").write_text("sample")
        (folder / "alias.html").symlink_to(folder / "view.html")
        (folder / "sub").symlink_to(folder, target_is_directory=True)
        pack = {"id":"sample", "official":False, "dir":str(folder), "permissions":[]}
        with patch.object(packs, "enabled_packs", return_value=[pack]), patch.object(packs, "list_packs", return_value=[pack]):
            for serve in (packs.doc_file, packs.frame_file):
                self.assertTrue(serve(self.ws, "sample", "view.html")[0].endswith(b"sample"))
                for name in ("alias.html", "sub/view.html", ".hidden", str(folder / "view.html")):
                    with self.subTest(name=name), self.assertRaises(PermissionError):
                        serve(self.ws, "sample", name)

    def test_pack_copy_and_restore_reject_redirected_folders(self):
        for root in (packs.local_root(self.ws), packs.shelf_root(self.ws)):
            root.mkdir(parents=True, exist_ok=True)
            (root / "sample").symlink_to(self.source, target_is_directory=True)
        with self.assertRaises(ValueError):
            pack_publish.preview(self.ws, "sample")
        with self.assertRaises(ValueError):
            packs.restore(self.ws, "sample", confirm=True)
        self.assertTrue((self.source / "SKILL.md").is_file())

    def test_catalog_and_proposal_files(self):
        catalog = self.ws / "catalog.json"
        catalog.symlink_to(self.other)
        with self.assertRaises(ValueError):
            pack_catalog.set_catalogs(self.ws, [str(catalog)])
        with self.assertRaises(ValueError):
            skill_grow._read_proposal(catalog)
        (self.ws / ".bridge").symlink_to(self.source, target_is_directory=True)
        with self.assertRaises(ValueError):
            skill_seed._load(self.ws, "a" * 32)
        with self.assertRaises(ValueError):
            skill_grow._proposal_file(self.ws, "sample", "workspace")

    def test_screen_skill_destination_is_registered(self):
        allowed = [str(self.source)]
        for key in ("user", "workspace", *allowed):
            self.assertEqual(skill_import.screen_destination(self.ws, allowed, key), key)
        with self.assertRaises(ValueError):
            skill_import.screen_destination(self.ws, allowed, str(self.root))

    def test_skill_scope_and_metadata(self):
        skill_import.add(self.ws, str(self.source))
        target = self.ws / "skills-user/sample"
        meta = target / skill_import.SOURCE
        meta.write_text(json.dumps({**json.loads(meta.read_text()), "dir": "invalid", "scope": "invalid", "name": "invalid"}))
        record, = skill_import.installed(self.ws)
        self.assertEqual((record["dir"], record["name"], record["scope"]), (str(target), "sample", "user"))

    def test_skill_names(self):
        for name in (".", ".."):
            with self.subTest(name=name), self.assertRaises(ValueError):
                skill_import._skill_name(self.source, name)

    def test_skill_selection(self):
        self.assertEqual(skill_import.scan(str(self.source))["skills"][0]["name"], "sample")
        with self.assertRaises(ValueError):
            skill_import.add(self.ws, str(self.source), paths=[str(self.source)])

    def test_skill_links_preserve_existing_copy(self):
        skill_import.add(self.ws, str(self.source))
        target = self.ws / "skills-user/sample/SKILL.md"
        (self.source / "SKILL.md").write_text("Updated")
        (self.source / "extra").symlink_to(self.other)
        with self.assertRaises(ValueError):
            skill_import.add(self.ws, str(self.source), name="sample")
        self.assertIn("Example", target.read_text())

    def test_failed_copy_keeps_existing_skill(self):
        skill_import.add(self.ws, str(self.source))
        target = self.ws / "skills-user/sample/SKILL.md"
        with patch.object(skill_import.shutil, "copytree", side_effect=OSError("copy interrupted")):
            with self.assertRaises(OSError):
                skill_import.add(self.ws, str(self.source))
        self.assertIn("Example", target.read_text())

    def test_skill_scan_and_scope_links(self):
        (self.source / "run.py").symlink_to(self.other)
        with self.assertRaises(ValueError):
            skill_import.scan(str(self.source))
        (self.ws / "skills-user").symlink_to(self.source, target_is_directory=True)
        with self.assertRaises(ValueError):
            skill_import._scope_dir(self.ws, "user")

    def test_pack_transfer(self):
        folder = self.ws / "packs/sample"
        folder.mkdir(parents=True)
        (folder / "pack.yaml").write_text("id: sample\nname: Sample\n")
        with packs.Fetched(str(folder)) as fetched:
            self.assertEqual(fetched.id, "sample")
        self.assertTrue(pack_bundle.export(self.ws, "sample")[1])
        (folder / "linked.txt").symlink_to(self.other)
        with self.assertRaises(ValueError):
            pack_bundle.export(self.ws, "sample")
        with self.assertRaises(ValueError), packs.Fetched(str(folder)):
            pass

    def test_fork_receipts_and_manifests(self):
        self.assertEqual(pack_code_fork._receipt(self.ws, "sample"), self.ws / ".bridge/code-forks/sample")
        (self.ws / ".bridge").mkdir()
        (self.ws / ".bridge/code-forks").symlink_to(self.source, target_is_directory=True)
        with self.assertRaises(ValueError):
            pack_code_fork._receipt(self.ws, "sample")
        (self.source / "pack.yaml").symlink_to(self.other)
        with self.assertRaises(ValueError):
            pack_fork._manifest(self.source)

    def test_template_copy_stays_in_workspace(self):
        data = self.source / "data"
        data.mkdir()
        (data / "a.txt").write_text("ordinary")
        with patch.object(packs, "enabled_packs", return_value=[{"id":"sample","dir": str(self.source)}]):
            packs.install_data(self.ws)
            self.assertEqual((self.ws / "data/a.txt").read_text(), "ordinary")
            (data / "extra").mkdir()
            (data / "extra/item.txt").write_text("sample")
            dest = self.ws / "data/extra"
            dest.symlink_to(self.root, target_is_directory=True)
            with self.assertRaises(ValueError):
                packs.install_data(self.ws)
            self.assertFalse((self.root / "item.txt").exists())

    def test_screen_catalogs_are_scoped(self):
        local = self.source / "catalog.json"
        local.write_text("{}")
        with self.assertRaises(ValueError):
            pack_catalog.set_screen_catalogs(self.ws, [], [str(local)])
        with self.assertRaises(ValueError):
            pack_catalog.set_screen_catalogs(self.ws, [self.source], [str(self.source / "SKILL.md")])
        urls = [str(local), "https://example.org/catalog.json"]
        self.assertEqual(pack_catalog.set_screen_catalogs(self.ws, [self.source], urls), urls)
        self.assertEqual(pack_catalog.set_screen_catalogs(self.ws, [], urls[:1]), urls[:1])

    def test_named_record_never_follows_a_redirect(self):
        with patch.object(packs, "enabled_packs", return_value=[{"id":"sample","permissions":["records"]}]):
            slot = dict(group="diary/日誌", key="entry")
            packs.store(self.ws, "sample", {"ok": True}, True, **slot)
            self.assertEqual(packs.store(self.ws, "sample", **slot), {"ok": True})
            record, = (self.ws / "data/pack-store/sample").glob("group-*/entry.json")
            record.unlink()
            record.symlink_to(self.other)
            with self.assertRaises(PermissionError):
                packs.store(self.ws, "sample", **slot)
            with self.assertRaises(PermissionError):
                packs.store(self.ws, "sample", {}, True, **slot)
            self.assertEqual(self.other.read_text(), "fixture")
            for key in ("../entry", "nested/entry", "entry.", ""):
                with self.assertRaises(ValueError):
                    packs.store(self.ws, "sample", {}, True, group="daily", key=key)

    def test_store_boundaries(self):
        folder = self.ws / "data/pack-store"
        folder.mkdir(parents=True)
        with patch.object(packs, "enabled_packs", return_value=[{"id":"sample","permissions":["records"]}]):
            packs.store(self.ws, "sample", {"ok": True}, True)
            self.assertEqual(packs.store(self.ws, "sample"), {"ok": True})
            path = folder / "sample.json"
            path.unlink()
            path.symlink_to(self.other)
            with self.assertRaises(PermissionError):
                packs.store(self.ws, "sample", {}, True)
            (folder / "sample").symlink_to(self.source, target_is_directory=True)
            with self.assertRaises(PermissionError):
                packs.store(self.ws, "sample", group="a", key="b")

    def test_extension_files(self):
        root = self.ws / "extensions"
        d = root / "sample"
        d.mkdir(parents=True)
        (d / "extension.yaml").write_text("id: sample\nscripts: [main.js]\n")
        (d / "main.js").write_text("/* example */")
        extensions.set_enabled(self.ws, "sample", True)
        self.assertIsNone(extensions.list_extensions(self.ws)[0]["error"])
        (d / "main.js").unlink()
        (d / "main.js").symlink_to(self.other)
        self.assertTrue(extensions.list_extensions(self.ws)[0]["error"])
        (d / "extension.yaml").unlink()
        (d / "extension.yaml").symlink_to(self.other)
        with self.assertRaises((ValueError, PermissionError)):
            extensions.set_enabled(self.ws, "sample", False)
        self.assertEqual(self.other.read_text(), "fixture")
        (root / "alias").symlink_to(d, target_is_directory=True)
        with self.assertRaises(PermissionError):
            extensions.static_file(self.ws, "alias", "main.js")
