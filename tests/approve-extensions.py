"""Approve every extension of a test workspace, as a click on the review screen would: approve-extensions.py <workspace> (HOME: test home)"""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import extension_approval  # noqa: E402
import extensions  # noqa: E402

ws = Path(sys.argv[1]).resolve()
items = extensions.list_extensions(ws)
extension_approval.approve(ws, items, {x["id"]: x["digest"] for x in items if x["pending"]})
