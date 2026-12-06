"""PC ごとの Claude Code 接続（アカウント）。接続ごとに設定フォルダ（CLAUDE_CONFIG_DIR）を分け、ログインと会話の記録を分ける。

一覧は <ワークスペース>/.bridge/claude-accounts.json、設定フォルダはワークスペースの外（~/.local/share/bridge/claude-accounts/<ID>）。
既定の Claude Code（~/.claude）は id "claude" のまま。追加した接続の id は "claude-<32桁>"。
"""
from __future__ import annotations

import json
import os
import shlex
from pathlib import Path

from agent_accounts import AccountStore

class ManagedClaude:
    """追加した Claude Code 接続。CLI は既定と同じものを使い、環境変数で設定フォルダだけ替える。"""

    def __init__(self, row: dict):
        if not is_account(row.get("id")):
            raise ValueError("Claude Code 接続 ID が不正です")
        self.id = row["id"]
        self.name = row["name"]
        self.label = f"Claude Code（{self.name}）"
        self.home = Path.home() / ".local" / "share" / "bridge" / "claude-accounts" / self.id

    def process_env(self, base=None) -> dict[str, str]:
        """API キーの環境変数を外し（既定のアカウントの課金に流れないように）、設定フォルダを替える。"""
        env = dict(os.environ if base is None else base)
        for key in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"):
            env.pop(key, None)
        env["CLAUDE_CONFIG_DIR"] = str(self.home)
        return env

    def login_command(self, executable: str) -> str:
        return shlex.join(["env", "-u", "ANTHROPIC_API_KEY", f"CLAUDE_CONFIG_DIR={self.home}", executable, "auth", "login"])

    def default_model(self) -> str | None:
        try:
            return json.loads((self.home / "settings.json").read_text(encoding="utf-8")).get("model") or None
        except Exception:
            return None

    def logged_in_hint(self) -> bool:
        """CLI を呼ばずに分かる目安: 一度でもログインすると .claude.json に oauthAccount が入る。"""
        try:
            return bool(json.loads((self.home / ".claude.json").read_text(encoding="utf-8")).get("oauthAccount"))
        except Exception:
            return False

STORE = AccountStore("claude", "Claude Code", "claude", ManagedClaude)
is_account = STORE.owns
list_accounts = STORE.list_accounts
find = STORE.find
add = STORE.add
rename = STORE.rename
remove = STORE.remove


def is_claude(agent) -> bool:
    return agent == "claude" or is_account(agent)
