"""VS Code in the browser with the diagram extension and one sample document (tests/vscode-diagram.browser.cjs).

Started by tests/verify.py --outside: VERIFY_WEB is the folder that has @vscode/test-web, FIXTURE_PORT the port.
"""
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

app, tools = Path(__file__).resolve().parents[1], Path(os.environ["VERIFY_WEB"])
work = Path(tempfile.mkdtemp(prefix="vscode-"))
subprocess.run(["node", str(app / "tools/vscode-diagram/build.cjs"), str(work / "extension")], check=True)
(work / "docs").mkdir()
shutil.copy(app / "tools/vscode-diagram/diagram.md", work / "docs")
raise SystemExit(subprocess.run(["node", str(tools / "node_modules/@vscode/test-web/out/server/index.js"), "--quality", "stable", "--browser", "none",
                                 "--port", os.environ["FIXTURE_PORT"], "--testRunnerDataDir", str(tools / "vscode-web"),
                                 "--extensionDevelopmentPath", str(work / "extension"), str(work / "docs")]).returncode)
