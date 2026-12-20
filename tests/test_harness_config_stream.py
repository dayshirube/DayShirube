"""Settings must remain readable even if the shared text cache fails."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import harness


class ConfigStreamTests(unittest.TestCase):
    def test_settings_bypass_text_cache_but_keep_parse_errors(self):
        parse = harness.yaml.safe_load

        def cached(value):
            if isinstance(value, str):
                raise TypeError("cache eviction")
            return parse(value)

        with tempfile.TemporaryDirectory() as folder, patch.object(harness.yaml, "safe_load", cached):
            path = Path(folder) / "harness.yaml"
            path.write_text("# no overrides", encoding="utf-8")
            self.assertEqual(harness._read(path), {})
            path.write_text("protect: [sample.yaml]", encoding="utf-8")
            self.assertEqual(harness._read(path)["protect"], ["sample.yaml"])
            path.write_text("protect: [", encoding="utf-8")
            self.assertIn("_error", harness._read(path))
