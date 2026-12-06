"""Antigravity の追加接続。Google Cloud ADC を接続ごとの gcloud 設定に保存する。"""
from __future__ import annotations

import os
import re
import shlex
from pathlib import Path

from agent_accounts import AccountStore
from agents import Antigravity


class ManagedAntigravity(Antigravity):
    provider = "antigravity"

    def __init__(self, row):
        self.id = row["id"]
        if not STORE.owns(self.id):
            raise ValueError("Antigravity 接続 ID が不正です")
        self.name = row["name"]
        self.label = f"Antigravity（{self.name}）"
        self.project = row.get("project")
        if not isinstance(self.project, str) or not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", self.project):
            raise ValueError("Google Cloud のプロジェクト ID を入力してください")
        self.home = Path.home() / ".local" / "share" / "bridge" / "antigravity-accounts" / self.id

    @property
    def credentials(self):
        return self.home / "application_default_credentials.json"

    def logged_in_hint(self):
        return self.credentials.is_file()

    def process_env(self, base=None):
        env = dict(os.environ if base is None else base)
        for key in ("GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GEMINI_BASE_URL", "AGY_LLM_GATEWAY_URL"):
            env.pop(key, None)
        env.update(AGY_ADC_AUTH="true", CLOUDSDK_CONFIG=str(self.home),
                   GOOGLE_APPLICATION_CREDENTIALS=str(self.credentials),
                   GOOGLE_CLOUD_PROJECT=self.project, GOOGLE_CLOUD_QUOTA_PROJECT=self.project)
        return env

    def session_settings(self) -> dict:
        return {"gcp": {"project": self.project}}

    def login_command(self):
        return shlex.join(["env", "-u", "GOOGLE_APPLICATION_CREDENTIALS", f"CLOUDSDK_CONFIG={self.home}",
                           "gcloud", "auth", "application-default", "login", "--project", self.project])

    def info(self, ws=None):
        row = super().info(ws)
        logged = self.logged_in_hint()
        return {**row, "account_provider": self.provider, "ok": row["ok"] and logged, "login_required": not logged}

    def setup(self):
        import agy_stats
        status = agy_stats.status(env=self.process_env(), check_login=self.logged_in_hint())
        return {"agent": self.id, "name": self.label, "account": self.name, "account_provider": self.provider,
                **status, "login_cmd": self.login_command(), "state_dir": str(self.home),
                "install": self.install, "doc": "docs/agents.md", "removal_note": STORE.removal_note}


STORE = AccountStore("antigravity", "Antigravity", "agy", ManagedAntigravity,
                     setup_fields=({"key": "project", "label": "Google Cloud のプロジェクト ID",
                                    "hint": "追加接続には Google Cloud のプロジェクトと gcloud が必要です。"},),
                     removal_note="この接続の認証情報を、この PC から消します。会話の記録は残ります。")
