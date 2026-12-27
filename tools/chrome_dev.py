"""Opt-in Native Messaging registration for the local macOS Dev build."""
import json
import os
from pathlib import Path

HOST = "com.dayshirube.dev.passwords"
CALLER = "chrome-extension://aedhahkimjhjkceglmncbiolejgkcidb/"


BROWSE_HOST = "com.dayshirube.dev.browse"
BROWSE_CALLER = "chrome-extension://pmkehihgphpakenlnifpdmldcihmnjel/"


def register(executable: Path, user_data: Path, *, remove=False, browse=False):
    host, origin = (BROWSE_HOST, BROWSE_CALLER) if browse else (HOST, CALLER)
    target = user_data / "NativeMessagingHosts" / (host + ".json")
    manifest = {"name": host, "description": "DayShirube Dev " + host.split(".")[-1], "type": "stdio",
                "path": str(executable.resolve()), "allowed_origins": [origin]}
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
