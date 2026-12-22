"""PC ごとの Codex 接続。認証と CLI の状態はワークスペースの外に置く。"""
from __future__ import annotations

import os
import shlex
from pathlib import Path

from agent_accounts import AccountStore
from agents import Codex

AUTH_FILE = ["-c", 'cli_auth_credentials_store="file"']


class ManagedCodex(Codex):
    provider = "codex"
    isolated_state = True
    def __init__(self, row: dict):
        self.id = row["id"]
        if not STORE.owns(self.id):
            raise ValueError("Codex 接続 ID が不正です")
        self.name = row["name"]
        self.label = f"Codex（{self.name}）"
        self.home = Path.home() / ".local" / "share" / "bridge" / "codex-accounts" / self.id

    def env(self) -> dict[str, str]:
        return {"CODEX_HOME": str(self.home)}

    def process_env(self, base=None) -> dict[str, str]:
        env = dict(os.environ if base is None else base)
        env.pop("CODEX_API_KEY", None)
        env.pop("OPENAI_API_KEY", None)
        return super().process_env(env)

    def state_dir(self) -> Path:
        return self.home / "state"

    def default_model(self) -> str | None:
        import codex_setup
        return codex_setup.default_model(self.home)

    def argv(self, exe, *args, **kwargs):
        argv = super().argv(exe, *args, **kwargs)
        return argv[:2] + AUTH_FILE + argv[2:]

    def login_command(self, executable: str) -> str:
        return shlex.join(["env", "-u", "CODEX_API_KEY", "-u", "OPENAI_API_KEY",
                           f"CODEX_HOME={self.home}", executable, *AUTH_FILE, "login"])

    def logged_in_hint(self) -> bool:
        return (self.home / "auth.json").is_file()

    def info(self, ws=None) -> dict:
        row = super().info(ws)
        authenticated = self.logged_in_hint()
        return {**row, "ok": row["ok"] and authenticated,
                "codex_account": self.name, "account_provider": self.provider, "login_required": not authenticated}


STORE = AccountStore("codex", "Codex", "codex", ManagedCodex)
list_accounts = STORE.list_accounts
add = STORE.add
rename = STORE.rename
remove = STORE.remove
