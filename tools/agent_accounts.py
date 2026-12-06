"""共通の接続一覧。認証の方法と保存場所は AI ごとのクラスで定義する。"""
from __future__ import annotations

import json
import re
import shutil
import tempfile
import uuid
from pathlib import Path


class AccountStore:
    def __init__(self, kind, label, cmd, account_type, *, setup_fields=(), removal_note=None):
        self.kind = kind
        self.label = label
        self.cmd = cmd
        self.account_type = account_type
        self.setup_fields = setup_fields
        self.removal_note = removal_note
        self.filename = f"{kind}-accounts.json"
        self.id_pattern = re.compile(re.escape(kind) + r"-[0-9a-f]{32}")

    def owns(self, account_id):
        return isinstance(account_id, str) and bool(self.id_pattern.fullmatch(account_id))

    def list_accounts(self, gen):
        try:
            rows = json.loads((gen / self.filename).read_text(encoding="utf-8"))
        except (FileNotFoundError, ValueError):
            return []
        if not isinstance(rows, list):
            return []
        return [row for row in rows if isinstance(row, dict) and self.owns(row.get("id"))
                and isinstance(row.get("name"), str)]

    def find(self, gen, account_id):
        if self.owns(account_id):
            return next((self.account_type(row) for row in self.list_accounts(gen) if row["id"] == account_id), None)
        return None

    def accounts(self, gen):
        return [self.account_type(row) for row in self.list_accounts(gen)]

    def account_rows(self, gen):
        return [{"id": account.id, "name": account.name, "login": account.logged_in_hint()}
                for account in self.accounts(gen)]

    def _name(self, rows, name, skip=None):
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 40:
            raise ValueError("接続名を1〜40文字で入力してください")
        name = name.strip()
        if any(row["id"] != skip and row["name"].casefold() == name.casefold() for row in rows):
            raise ValueError(f"同じ名前の {self.label} 接続があります")
        return name

    def _save(self, gen, rows):
        gen.mkdir(parents=True, exist_ok=True)
        tmp = None
        try:
            with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=gen, delete=False) as stream:
                tmp = Path(stream.name)
                json.dump(rows, stream, ensure_ascii=False, indent=2)
            tmp.replace(gen / self.filename)
        finally:
            if tmp is not None:
                tmp.unlink(missing_ok=True)

    def add(self, gen, name, **fields):
        rows = self.list_accounts(gen)
        row = {**fields, "id": f"{self.kind}-{uuid.uuid4().hex}", "name": self._name(rows, name)}
        account = self.account_type(row)
        account.home.mkdir(mode=0o700, parents=True)
        try:
            self._save(gen, [*rows, row])
        except OSError:
            account.home.rmdir()
            raise
        return row

    def _row(self, rows, account_id):
        row = next((row for row in rows if row["id"] == account_id), None)
        if row is None:
            raise ValueError(f"{self.label} 接続が見つかりません")
        return row

    def rename(self, gen, account_id, name):
        rows = self.list_accounts(gen)
        row = self._row(rows, account_id)
        row["name"] = self._name(rows, name, skip=account_id)
        self._save(gen, rows)
        return row

    def remove(self, gen, account_id):
        rows = self.list_accounts(gen)
        home = self.account_type(self._row(rows, account_id)).home
        self._save(gen, [row for row in rows if row["id"] != account_id])
        if home.is_dir():
            shutil.rmtree(home)


def stores():
    from antigravity_accounts import STORE as antigravity
    from claude_accounts import STORE as claude
    from codex_accounts import STORE as codex
    return {store.kind: store for store in (claude, codex, antigravity)}
