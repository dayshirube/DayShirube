import datetime as dt
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import yaml  # noqa: E402
import yaml_cache  # noqa: E402


class YamlCacheTest(unittest.TestCase):
    def test_reuses_parse_without_sharing_objects(self):
        yaml_cache.install()
        text = "tasks:\n  - id: PROJ-1\n    due: 2026-12-05\n    tags: [a]\n"
        a = yaml.safe_load(text)
        a["tasks"][0]["tags"].append("b")
        a["tasks"].append({"id": "PROJ-2"})
        b = yaml.safe_load(text)
        self.assertEqual(b, {"tasks": [{"id": "PROJ-1", "due": dt.date(2026, 12, 5), "tags": ["a"]}]})

    def test_install_is_idempotent_and_streams_pass_through(self):
        yaml_cache.install()
        first = yaml.safe_load
        yaml_cache.install()
        self.assertIs(yaml.safe_load, first)
        import io
        self.assertEqual(yaml.safe_load(io.StringIO("x: 1\n")), {"x": 1})


if __name__ == "__main__":
    unittest.main()
