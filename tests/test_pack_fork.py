"""パックの派生（tools/pack_fork.py）: 着せ替えを元との差だけで持ち、元の更新についていく・切り離す・配れない派生。"""
from pathlib import Path
import json
import shutil
import sys
import tempfile
import unittest
from unittest import mock

import yaml

CORE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CORE / "tools"))
import pack_fork  # noqa: E402
import pack_catalog  # noqa: E402
import pack_publish  # noqa: E402
import packs  # noqa: E402
import theme  # noqa: E402
import theme_editor  # noqa: E402


class PackFork(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.ws = Path(self.tmp.name)
        (self.ws / "data").mkdir()
        (self.ws / "data" / "packs.yaml").write_text("installed_official: []\n", encoding="utf-8")
        (self.ws / "AGENTS.md").write_text("# 入口\n", encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def read(self, pid, name):
        return yaml.safe_load((self.ws / "packs" / pid / name).read_text(encoding="utf-8"))

    def test_merge_and_diff_are_inverse(self):
        base = {"version": 1, "light": {"page": "#111111", "ink": "#eeeeee"}, "shape": {"radius": "small"}, "texture": "paper"}
        full = {"version": 1, "light": {"page": "#222222", "ink": "#eeeeee"}, "shape": {"radius": "small"}, "texture": "dots"}
        d = pack_fork.diff(base, full)
        self.assertEqual(d, {"version": 1, "light": {"page": "#222222"}, "texture": "dots"})
        self.assertEqual(pack_fork.merge(base, d), full)

    def test_editor_fork_keeps_only_diff_and_follows_parent(self):
        t = theme_editor.load(self.ws, "skin-aurora")["theme"]
        t["light"]["accent"] = "#2f7a4a"
        r = theme_editor.save(self.ws, {"base": "skin-aurora", "name": "オーロラの緑", "theme": t})
        pid = r["id"]
        self.assertEqual(self.read(pid, "theme.yaml"), {"version": 1, "light": {"accent": "#2f7a4a"}})
        based = self.read(pid, "pack.yaml")["based_on"]
        self.assertEqual((based["id"], based["source"], based["mode"]), ("skin-aurora", "official", "values"))
        self.assertEqual(based["sha256"], packs.tree_hash(CORE / "packs" / "skin-aurora"))
        p = {x["id"]: x for x in r["packs"]}[pid]
        self.assertEqual((p["error"], p["based_on"]["name"], p["enabled"]), (None, "オーロラ", True))
        css = packs.skin_css(self.ws, pid)
        self.assertIn("--accent: #2f7a4a;", css)
        self.assertIn("--page: #ecf4f7;", css)
        # 直す: 読み込みは元を重ねた見た目、保存は差だけ
        loaded = theme_editor.load(self.ws, pid)
        self.assertTrue(loaded["editable"])
        self.assertEqual(loaded["theme"]["light"]["page"], "#ecf4f7")
        loaded["theme"]["dark"]["accent"] = "#3a9a5c"
        theme_editor.save(self.ws, {"id": pid, "name": "オーロラの緑", "theme": loaded["theme"]})
        self.assertEqual(self.read(pid, "theme.yaml"), {"version": 1, "light": {"accent": "#2f7a4a"}, "dark": {"accent": "#3a9a5c"}})

    def test_parent_update_flows_into_fork(self):
        # 元を手元に写して、元の色を変える（本体の更新の代わり）
        parent = self.ws / "packs" / "base-skin"
        shutil.copytree(CORE / "packs" / "skin-aurora", parent)
        m = yaml.safe_load((parent / "pack.yaml").read_text(encoding="utf-8"))
        m["id"] = "base-skin"
        (parent / "pack.yaml").write_text(yaml.safe_dump(m, allow_unicode=True), encoding="utf-8")
        d = pack_fork.write_fork(self.ws, "my-aurora", "", "base-skin")
        self.assertEqual(self.read("my-aurora", "pack.yaml")["based_on"]["source"], "local")
        pack_fork.save_diff(d, pack_fork.merge(pack_fork.theme_raw(parent), {"light": {"accent": "#2f7a4a"}}))
        self.assertIn("--page: #ecf4f7;", theme.css_for(d, "my-aurora"))
        raw = yaml.safe_load((parent / "theme.yaml").read_text(encoding="utf-8"))
        raw["light"]["page"] = "#f6f2ea"
        (parent / "theme.yaml").write_text(yaml.safe_dump(raw), encoding="utf-8")
        m["version"] = "9.0.0"
        (parent / "pack.yaml").write_text(yaml.safe_dump(m, allow_unicode=True), encoding="utf-8")
        css = theme.css_for(d, "my-aurora")
        self.assertIn("--page: #f6f2ea;", css, "元の更新は派生にもそのまま効く")
        self.assertIn("--accent: #2f7a4a;", css, "自分で変えたところは残る")
        info = pack_fork.parent_info(d)
        self.assertEqual((info["version"], info["current"], info["updated"]), ("1.1.0", "9.0.0", True))
        # 切り離す: 今の見た目を全部書き、元の更新にはついていかない
        pack_fork.detach(self.ws, "my-aurora")
        self.assertNotIn("based_on", self.read("my-aurora", "pack.yaml"))
        self.assertEqual(self.read("my-aurora", "theme.yaml")["light"]["page"], "#f6f2ea")
        raw["light"]["page"] = "#ffffff"
        (parent / "theme.yaml").write_text(yaml.safe_dump(raw), encoding="utf-8")
        self.assertIn("--page: #f6f2ea;", theme.css_for(d, "my-aurora"))

    def test_editor_preserves_upstream_changes_during_a_save(self):
        app = self.ws / "core"
        parent = app / "packs" / "skin-aurora"
        shutil.copytree(CORE / "packs" / "skin-aurora", parent)
        with mock.patch.object(packs, "APP", app):
            loaded = theme_editor.load(self.ws, "skin-aurora")["theme"]
            updated = pack_fork.merge(loaded, {"light": {"page": "#f6f2ea"}})
            (parent / "theme.yaml").write_text(yaml.safe_dump(updated), encoding="utf-8")
            changed = pack_fork.merge(loaded, {"light": {"accent": "#2f7a4a"}})
            pid = theme_editor.save(self.ws, {"base": "skin-aurora", "name": "オーロラの緑",
                                              "theme": changed, "original": loaded})["id"]
            self.assertEqual(self.read(pid, "theme.yaml"), {"version": 1, "light": {"accent": "#2f7a4a"}})
            self.assertIn("--page: #f6f2ea;", packs.skin_css(self.ws, pid))

            loaded = theme_editor.load(self.ws, pid)["theme"]
            updated["dark"]["page"] = "#100e0c"
            (parent / "theme.yaml").write_text(yaml.safe_dump(updated), encoding="utf-8")
            changed = pack_fork.merge(loaded, {"light": {"accent": updated["light"]["accent"]}})
            theme_editor.save(self.ws, {"id": pid, "name": "オーロラ: 緑", "theme": changed, "original": loaded})
            self.assertEqual(self.read(pid, "theme.yaml"), {"version": 1})
            self.assertEqual(self.read(pid, "pack.yaml")["name"], "オーロラ: 緑")
            self.assertIn("--page: #100e0c;", packs.skin_css(self.ws, pid))

    def test_rejects_bad_based_on(self):
        with self.assertRaisesRegex(ValueError, "着せ替えだけ"):
            pack_fork.write_fork(self.ws, "my-cal", "", "calendar")
        d = pack_fork.write_fork(self.ws, "my-a", "", "skin-aurora")
        m = yaml.safe_load((d / "pack.yaml").read_text(encoding="utf-8"))
        for based, msg in (({"id": "skin-aurora", "mode": "code"}, "values"), ({"id": "nothing-here"}, "見つかりません"),
                           ({"id": "skin-aurora", "source": "catalog"}, "source")):
            m["based_on"] = based
            (d / "pack.yaml").write_text(yaml.safe_dump(m, allow_unicode=True), encoding="utf-8")
            rec = {x["id"]: x for x in packs.list_packs(self.ws)}["my-a"]
            self.assertIn(msg, rec["error"] or "", based)
        # 輪になっている
        m["based_on"] = {"id": "my-a", "source": "local"}
        (d / "pack.yaml").write_text(yaml.safe_dump(m, allow_unicode=True), encoding="utf-8")
        self.assertIn("輪", {x["id"]: x for x in packs.list_packs(self.ws)}["my-a"]["error"] or "")

    def test_local_fork_cannot_be_published(self):
        parent = self.ws / "packs" / "base-skin"
        shutil.copytree(CORE / "packs" / "skin-aurora", parent)
        m = yaml.safe_load((parent / "pack.yaml").read_text(encoding="utf-8"))
        m["id"] = "base-skin"
        (parent / "pack.yaml").write_text(yaml.safe_dump(m, allow_unicode=True), encoding="utf-8")
        pack_fork.write_fork(self.ws, "my-aurora", "", "base-skin")
        with mock.patch.object(pack_publish, "publish_root", return_value=self.ws / ".bridge" / "publish"):
            with self.assertRaisesRegex(ValueError, "detach"):
                pack_publish.preview(self.ws, "my-aurora")

    def test_catalog_fork_distribution_and_updates(self):
        base_catalog = "https://themes.example.com/catalog.json"
        author_catalog = "https://author.example.com/catalog.json"
        decoy_catalog = "https://elsewhere.example.com/catalog.json"
        distribution = self.ws / "distribution"
        base = distribution / "base-skin"
        shutil.copytree(CORE / "packs" / "skin-aurora", base)
        manifest = pack_fork._manifest(base)
        manifest.update(id="base-skin", version="1.0.0", source_catalog=decoy_catalog, sharing="open")
        (base / "pack.yaml").write_text(yaml.safe_dump(manifest, allow_unicode=True), encoding="utf-8")

        def entry(folder):
            fields = pack_fork._manifest(folder)
            return {key: fields[key] for key in ("id", "name", "version")} | {
                "source": str(folder), "sha256": packs.tree_hash(folder),
            }

        catalogs = {base_catalog: {"packs": [entry(base)]}, author_catalog: {"packs": []},
                    decoy_catalog: {"packs": [entry(base)]}}
        receiver = self.ws / "receiver"
        with mock.patch.object(pack_catalog, "_read", side_effect=catalogs.__getitem__):
            pack_catalog.set_catalogs(self.ws, [base_catalog])
            packs.add(self.ws, str(base))
            author = pack_fork.write_fork(self.ws, "author-skin", "作者の着せ替え", "base-skin")
            self.assertEqual(pack_fork._manifest(author)["based_on"]["source"], "local")
            self.assertNotIn("source_catalog", self.read("base-skin", "pack.yaml"))
            migration = pack_catalog.check_update(self.ws, "base-skin")
            self.assertFalse(migration["same"])
            pack_catalog.apply_update(self.ws, "base-skin", expected=migration["token"])
            self.assertEqual(self.read("base-skin", "pack.yaml")["source_catalog"], base_catalog)
            (author / "theme.yaml").write_text('version: 1\nlight: {accent: "#2f7a4a"}\n', encoding="utf-8")
            # 元の作者が「自分用の改造まで」（sharing が無い・personal）なら、派生は配布候補にできない
            installed = packs.local_root(self.ws) / "base-skin" / "pack.yaml"
            original = installed.read_text(encoding="utf-8")
            installed.write_text(original.replace("sharing: open", "sharing: personal"), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "派生の公開を許可していません"):
                pack_publish.preview(self.ws, "author-skin")
            installed.write_text(original, encoding="utf-8")
            candidate = pack_publish.preview(self.ws, "author-skin")
            self.assertEqual(pack_fork._manifest(candidate["path"])["based_on"]["catalog"], base_catalog)
            catalogs[author_catalog]["packs"] = [entry(candidate["path"])]
            self.assertNotIn("source_catalog", pack_fork._manifest(candidate["path"]))

            pack_catalog.set_catalogs(receiver, [author_catalog, decoy_catalog])
            with self.assertRaisesRegex(ValueError, "登録済みの配布元"):
                pack_catalog.add_from_catalog(receiver, "author-skin", author_catalog)
            self.assertFalse((receiver / "packs" / "author-skin").exists())
            pack_catalog.add_from_catalog(receiver, "base-skin", decoy_catalog)
            pack_catalog.set_catalogs(receiver, [author_catalog, decoy_catalog, base_catalog])
            with self.assertRaisesRegex(ValueError, "配布元が一致しません"):
                pack_catalog.add_from_catalog(receiver, "author-skin", author_catalog)
            self.assertTrue(next(x for x in pack_catalog.listing(receiver)["packs"] if x["catalog_url"] == base_catalog)["id_in_use"])
            packs.remove(receiver, "base-skin")

            added = pack_catalog.add_from_catalog(receiver, "author-skin", author_catalog)
            self.assertEqual(added["based_on"]["catalog"], base_catalog)
            self.assertFalse(added["enabled"])
            self.assertFalse(packs.packs_by_id(receiver)["base-skin"]["enabled"])
            with self.assertRaisesRegex(ValueError, "このパックを使っています"):
                packs.remove(receiver, "base-skin")
            self.assertFalse(theme_editor.load(receiver, "author-skin")["editable"])
            pack_fork.write_fork(receiver, "my-skin", "私の着せ替え", "author-skin")
            packs.set_enabled(receiver, "my-skin", True, confirm=True)
            (receiver / "packs/my-skin/theme.yaml").write_text('version: 1\nshape: {radius: small}\n', encoding="utf-8")
            self.assertIn("--accent: #2f7a4a;", packs.skin_css(receiver, "my-skin"))

            raw = pack_fork._theme(base)
            raw["light"]["page"] = "#f6f2ea"
            (base / "theme.yaml").write_text(yaml.safe_dump(raw), encoding="utf-8")
            manifest["version"] = "2.0.0"
            (base / "pack.yaml").write_text(yaml.safe_dump(manifest, allow_unicode=True), encoding="utf-8")
            catalogs[base_catalog]["packs"] = [entry(base)]
            change = pack_catalog.check_update(receiver, "base-skin")
            pack_catalog.apply_update(receiver, "base-skin", expected=change["token"])
            self.assertIn("--page: #f6f2ea;", packs.skin_css(receiver, "my-skin"))
            self.assertIn("--accent: #2f7a4a;", packs.skin_css(receiver, "my-skin"))

            fields = pack_fork._manifest(author)
            fields["version"] = "0.2.0"
            (author / "pack.yaml").write_text(yaml.safe_dump(fields, allow_unicode=True), encoding="utf-8")
            (author / "theme.yaml").write_text('version: 1\nlight: {accent: "#3c5068"}\n', encoding="utf-8")
            candidate = pack_publish.preview(self.ws, "author-skin")
            catalogs[author_catalog]["packs"] = [entry(candidate["path"])]
            update = pack_catalog.check_update(receiver, "author-skin")
            with self.assertRaisesRegex(ValueError, "開き直して"):
                pack_catalog.apply_update(receiver, "author-skin", expected=change["token"])
            self.assertIn("--accent: #2f7a4a;", packs.skin_css(receiver, "my-skin"))
            pack_catalog.apply_update(receiver, "author-skin", expected=update["token"])
            self.assertIn("--accent: #3c5068;", packs.skin_css(receiver, "my-skin"))
            self.assertIn("--page: #f6f2ea;", packs.skin_css(receiver, "my-skin"))
            self.assertEqual(pack_fork.theme_raw(receiver / "packs/my-skin")["shape"]["radius"], "small")

    def test_catalog_fork_rejects_dependency_with_modified_files(self):
        upstream = self.ws / "upstream"
        parent = upstream / "base-skin"
        shutil.copytree(CORE / "packs" / "skin-aurora", parent)
        fields = pack_fork._manifest(parent)
        fields["id"] = parent.name
        (parent / "pack.yaml").write_text(yaml.safe_dump(fields), encoding="utf-8")
        catalog = self.ws / "catalog.json"
        child = upstream / "child-skin"
        child.mkdir()
        (child / "pack.yaml").write_text(yaml.safe_dump({"id": child.name, "kind": "skin", "based_on": {
            "id": parent.name, "source": "catalog", "catalog": str(catalog),
        }}), encoding="utf-8")
        (child / "theme.yaml").write_text("version: 1\n", encoding="utf-8")
        entries = [{"id": p.name, "source": str(p), "sha256": packs.tree_hash(p)} for p in (parent, child)]
        catalog.write_text(json.dumps({"packs": entries}), encoding="utf-8")
        pack_catalog.set_catalogs(self.ws, [str(catalog)])
        (parent / "theme.yaml").write_text("version: 123\n", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "ハッシュと合いません"):
            pack_catalog.add_from_catalog(self.ws, child.name, str(catalog))
        self.assertEqual(list((self.ws / "packs").iterdir()), [])


if __name__ == "__main__":
    unittest.main()
