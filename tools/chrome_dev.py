"""Opt-in Native Messaging registration for the local macOS Dev build."""
import json
import os
from pathlib import Path

HOST = "com.dayshirube.dev.passwords"
CALLER = "chrome-extension://aedhahkimjhjkceglmncbiolejgkcidb/"


def register(executable: Path, user_data: Path, *, remove=False):
    target = user_data / "NativeMessagingHosts" / (HOST + ".json")
    manifest = {"name": HOST, "description": "DayShirube Dev passwords", "type": "stdio",
                "path": str(executable.resolve()), "allowed_origins": [CALLER]}
    if target.is_symlink() or (target.exists() and json.loads(target.read_text()) != manifest):
        raise SystemExit("Another registration exists. Left it untouched.")
    if remove:
        target.unlink(missing_ok=True)
        return
    if not executable.is_file() or not os.access(executable, os.X_OK):
        raise SystemExit("Build DayShirube Dev first.")
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists():
        with target.open("x", encoding="utf-8") as f:
            json.dump(manifest, f)
    print("Registered DayShirube Dev for Chrome.")
