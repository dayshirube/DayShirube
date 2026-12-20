"""Stage one import, with an undo record for interrupted multi-file commits."""
import json
import os
import re
import tempfile
import socket
from pathlib import Path


def replace(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
            f.close()
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)


class Batch:
    def __init__(self, root):
        self.root = root
        self.validate = None
        self.settings = None
        self.undo = root / ".journal-undo"
        self.before = {}
        self.after = {}

    def read(self, path, default):
        if path not in self.before:
            self.before[path] = path.read_bytes().decode() if path.exists() else None
        data = self.after.get(path, self.before[path])
        return json.loads(data) if data is not None else default

    def stage(self, path, data):
        prior = self.read(path, None) or {}
        if path.parent.name == "group-journal":
            history = prior.get("period_history", [])
            if history and history[-1]["action"] == "close":
                raise SystemExit(f"{path.stem} は締め済みです。画面から理由を記録して解除してください")
            if json.loads(data).get("period_history", []) != history:
                raise SystemExit("締め履歴の変更は画面から行ってください")
        if len(data.encode()) > 256 * 1024:
            raise SystemExit(f"{path.stem}: over 256KB")
        self.after[path] = data

    def recover(self, written=None):
        if not self.undo.exists():
            return
        for key, (old, new) in json.loads(self.undo.read_text(encoding="utf-8")).items():
            if not re.fullmatch(r"group-journal/[0-9]{4}-[0-9]{2}\.json|group-preopening/items\.json", key):
                raise SystemExit("復旧対象が不正です")
            path = self.root / key
            if written is not None and path not in written:
                continue
            current = path.read_bytes().decode() if path.exists() else None
            if current == old:
                continue
            if current != new:
                raise SystemExit(f"復旧中に別の更新を検出しました。{key} を確認してください")
            if old is None:
                path.unlink()
            else:
                replace(path, old)
        self.undo.unlink()

    def request(self, changes):
        address = os.environ.get("DAYSHIRUBE_JOURNAL_CHANNEL")
        if not address:
            raise SystemExit("本人確認モードです。DayShirubeで新しいチャットを開き、取込を依頼してください")
        try:
            with socket.socket(socket.AF_UNIX) as client:
                client.settimeout(30)
                client.connect(address)
                client.sendall(json.dumps(changes, ensure_ascii=False).encode())
                client.shutdown(socket.SHUT_WR)
                if client.recv(16) != b"OK":
                    raise SystemExit("仕訳候補を保存できません。変更内容と最新の帳簿を確認してください")
        except OSError as exc:
            raise SystemExit("保存結果を確認できません。再取込の前に帳簿を再読込してください") from exc

    def changes(self):
        return {p.relative_to(self.root).as_posix(): [self.before[p], data]
                for p, data in self.after.items()}

    def commit(self):
        if not self.after:
            return
        record = self.changes()
        replace(self.undo, json.dumps(record, ensure_ascii=False))
        written = set()
        try:
            for path, data in self.after.items():
                current = path.read_bytes().decode() if path.exists() else None
                if current != self.before[path]:
                    raise SystemExit(f"{path.stem} が変更されました。再読込してください")
                written.add(path)
                replace(path, data)
            if self.validate:
                self.validate()
            self.undo.unlink()
        except BaseException:
            self.recover(written)
            raise
