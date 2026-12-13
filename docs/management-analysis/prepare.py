"""Assemble the standalone preview as a sandbox pack in a new folder."""
from pathlib import Path
import re
import shutil
import sys

source = Path(__file__).resolve().parent
destination = Path(sys.argv[1]) / "management-analysis"
destination.mkdir(parents=True, exist_ok=False)
for name in ("pack.yaml", "README.md", "CHANGELOG.md", "management.css", "management.js",
             "cloud.js", "business.js", "finance.css", "cashflow.js", "finance.js", "breakeven.js", "breakeven.css"):
    shutil.copyfile(source / name, destination / name)
for name in ("skills", "docs"):
    shutil.copytree(source / name, destination / name)
for name in ("competitor-simulation.js", "competitor-cdf.js"):
    shutil.copyfile(source.parent / name, destination / name)
html = (source.parent / "competitor-watch.html").read_text(encoding="utf-8")
html = html.replace("../app/ui-parts.css", "/pack-ui.css").replace(
    '<script src="../app/pack-ui.js"></script>',
    '<script src="/pack-sdk.js"></script>\n<script src="/pack-ui.js"></script>',
)
html = html.replace('="management-analysis/', '="')
html = html.replace('<script src="business.js">', '<script src="cloud.js"></script>\n<script src="business.js">')
# Scale the legacy mock's type with the user's preference in the pack frame.
html = re.sub(r"(font(?:-size)?:\s*)([\d.]+px)", r"\1calc(\2 * var(--fs, 1))", html)
(destination / "index.html").write_text(html, encoding="utf-8")
